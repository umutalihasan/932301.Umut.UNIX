#!/bin/sh

# Практическая работа «Скрипт для сборки»
#
# Скрипт принимает один исходный файл и собирает его во временном каталоге.
# Имя конечного файла берётся из специального комментария Output:.
#
# Понятные примеры строки с именем результата:
#   // Output: hello
#   /* Output: hello */
#   % Output: report.pdf
#
# Поддерживаются:
#   .c              -> сборка через cc
#   .cpp, .cxx, .cc -> сборка через C++ компилятор
#   .tex            -> сборка PDF через LaTeX

# Коды завершения.
EX_USAGE=1
EX_NO_SOURCE=2
EX_TMPDIR=3
EX_NO_OUTPUT=4
EX_UNSUPPORTED=5
EX_NO_TOOL=6
EX_CD_TMP=7
EX_BUILD=8
EX_NO_RESULT=9

SCRIPT_NAME=$(basename "$0")
TMP_DIR=

cleanup() {
    if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
        rm -rf -- "$TMP_DIR"
    fi
}

fail() {
    CODE=$1
    shift
    printf '%s: %s\n' "$SCRIPT_NAME" "$*" >&2
    exit "$CODE"
}

trim_name() {
    printf '%s\n' "$1" | sed "s/^[[:space:]]*//; s/[[:space:]]*$//; s/^['\"]//; s/['\"]$//"
}

find_output_name() {
    SOURCE_FILE=$1
    OUTPUT_LINE=

    # Сначала ищем комментарий вида: // Output: name
    OUTPUT_LINE=$(grep -E '^[[:space:]]*//[[:space:]]*Output:[[:space:]]*' "$SOURCE_FILE" | head -n 1)
    if [ -n "$OUTPUT_LINE" ]; then
        printf '%s\n' "$OUTPUT_LINE" | sed 's/^[[:space:]]*\/\/[[:space:]]*Output:[[:space:]]*//'
        return 0
    fi

    # Потом ищем комментарий вида: /* Output: name */
    OUTPUT_LINE=$(grep -E '^[[:space:]]*/\*[[:space:]]*Output:[[:space:]]*' "$SOURCE_FILE" | head -n 1)
    if [ -n "$OUTPUT_LINE" ]; then
        printf '%s\n' "$OUTPUT_LINE" \
        | sed 's/^[[:space:]]*\/\*[[:space:]]*Output:[[:space:]]*//' \
        | sed 's/[[:space:]]*\*\/.*$//'
        return 0
    fi

    # Для TeX ищем комментарий вида: % Output: name
    OUTPUT_LINE=$(grep -E '^[[:space:]]*%[[:space:]]*Output:[[:space:]]*' "$SOURCE_FILE" | head -n 1)
    if [ -n "$OUTPUT_LINE" ]; then
        printf '%s\n' "$OUTPUT_LINE" | sed 's/^[[:space:]]*%[[:space:]]*Output:[[:space:]]*//'
        return 0
    fi

    return 1
}

trap 'cleanup' EXIT HUP INT TERM QUIT

if [ "$#" -ne 1 ]; then
    fail "$EX_USAGE" "usage: $SCRIPT_NAME <source-file>"
fi

SOURCE_FILE=$1
if [ ! -f "$SOURCE_FILE" ]; then
    fail "$EX_NO_SOURCE" "source file not found: $SOURCE_FILE"
fi

# Каталог исходного файла нужен для того, чтобы потом положить результат рядом с ним.
SOURCE_DIR=$(cd "$(dirname -- "$SOURCE_FILE")" && pwd) \
    || fail "$EX_NO_SOURCE" "cannot resolve source directory"
SOURCE_NAME=$(basename -- "$SOURCE_FILE")
SOURCE_EXT=${SOURCE_NAME##*.}

OUTPUT_NAME=$(find_output_name "$SOURCE_FILE")
OUTPUT_NAME=$(trim_name "$OUTPUT_NAME")
if [ -z "$OUTPUT_NAME" ]; then
    fail "$EX_NO_OUTPUT" "missing Output: directive in $SOURCE_NAME"
fi

# Выбираем подходящий инструмент сборки.
COMPILER=
case "$SOURCE_EXT" in
    c)
        COMPILER=cc
        command -v "$COMPILER" >/dev/null 2>&1 \
            || fail "$EX_NO_TOOL" "compiler not found: $COMPILER"
        ;;
    cpp|cxx|cc)
        for CANDIDATE in c++ g++ clang++; do
            if command -v "$CANDIDATE" >/dev/null 2>&1; then
                COMPILER=$CANDIDATE
                break
            fi
        done
        [ -n "$COMPILER" ] || fail "$EX_NO_TOOL" "C++ compiler not found"
        ;;
    tex)
        for CANDIDATE in pdflatex lualatex xelatex; do
            if command -v "$CANDIDATE" >/dev/null 2>&1; then
                COMPILER=$CANDIDATE
                break
            fi
        done
        [ -n "$COMPILER" ] || fail "$EX_NO_TOOL" "TeX compiler not found"
        ;;
    *)
        fail "$EX_UNSUPPORTED" "unsupported source type: .$SOURCE_EXT"
        ;;
esac

# Все промежуточные файлы будут жить только во временном каталоге.
TMP_DIR=$(mktemp -d) || fail "$EX_TMPDIR" "cannot create temporary directory"
cp -- "$SOURCE_FILE" "$TMP_DIR/$SOURCE_NAME" \
    || fail "$EX_BUILD" "cannot copy source file"
cd -- "$TMP_DIR" || fail "$EX_CD_TMP" "cannot enter temporary directory"

printf 'building %s -> %s\n' "$SOURCE_NAME" "$OUTPUT_NAME"

case "$SOURCE_EXT" in
    c|cpp|cxx|cc)
        "$COMPILER" -o "$OUTPUT_NAME" "$SOURCE_NAME" \
            || fail "$EX_BUILD" "build failed"

        [ -f "$OUTPUT_NAME" ] \
            || fail "$EX_NO_RESULT" "output file not produced: $OUTPUT_NAME"

        cp -- "$OUTPUT_NAME" "$SOURCE_DIR/$OUTPUT_NAME" \
            || fail "$EX_NO_RESULT" "cannot copy result to source directory"
        ;;
    tex)
        # Для TeX итогом считаем PDF.
        PDF_NAME=$OUTPUT_NAME
        case "$PDF_NAME" in
            *.pdf) ;;
            *) PDF_NAME=${PDF_NAME}.pdf ;;
        esac

        JOB_NAME=${PDF_NAME%.pdf}
        "$COMPILER" -interaction=nonstopmode -jobname="$JOB_NAME" "$SOURCE_NAME" >/dev/null \
            || fail "$EX_BUILD" "build failed"

        [ -f "$PDF_NAME" ] \
            || fail "$EX_NO_RESULT" "output file not produced: $PDF_NAME"

        cp -- "$PDF_NAME" "$SOURCE_DIR/$PDF_NAME" \
            || fail "$EX_NO_RESULT" "cannot copy result to source directory"

        OUTPUT_NAME=$PDF_NAME
        ;;
esac

printf 'ok: %s\n' "$SOURCE_DIR/$OUTPUT_NAME"
exit 0
