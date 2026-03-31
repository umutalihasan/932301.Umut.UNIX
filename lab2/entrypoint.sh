#!/bin/sh

set -eu

# Практическая работа «Конкурентный контейнер»
#
# Контейнер работает с общим каталогом SHARED_DIR.
# В бесконечном цикле он делает две операции:
#   1. создаёт файл в общем каталоге;
#   2. через секунду удаляет этот файл.
#
# Имя файла выбирается как первое свободное: 001, 002, 003 и так далее.
# Выбор имени и само создание файла выполняются внутри flock,
# чтобы несколько контейнеров не взяли одно и то же имя одновременно.
#
# В каждый созданный файл контейнер записывает:
#   - свой постоянный идентификатор CONTAINER_ID;
#   - свой локальный номер FILE_SEQ.

SHARED_DIR=${SHARED_DIR:-/shared}
LOCK_FILE=$SHARED_DIR/.lock
CURRENT_FILE=
FILE_SEQ=0
CONTAINER_ID=

cleanup() {
    # Если контейнер остановили между созданием и удалением файла,
    # убираем за собой этот файл.
    if [ -n "$CURRENT_FILE" ] && [ -f "$CURRENT_FILE" ]; then
        rm -f -- "$CURRENT_FILE"
    fi
}

make_container_id() {
    ID=$(dd if=/dev/urandom bs=16 count=1 2>/dev/null \
        | od -An -tx1 \
        | tr -d ' \n' \
        | cut -c1-12)

    if [ -n "$ID" ]; then
        printf '%s\n' "$ID"
    else
        # Запасной вариант, если случайные байты недоступны.
        printf '%s\n' "$(date +%s)-$$"
    fi
}

reserve_file_name() {
    NUMBER=1

    # В критической секции только поиск первого свободного имени
    # и мгновенное создание пустого файла с этим именем.
    flock 9
    while :; do
        FILE_NAME=$(printf '%03d' "$NUMBER")
        FILE_PATH=$SHARED_DIR/$FILE_NAME

        if [ ! -e "$FILE_PATH" ]; then
            : > "$FILE_PATH"
            flock -u 9
            printf '%s\n' "$FILE_PATH"
            return 0
        fi

        NUMBER=$((NUMBER + 1))
    done
}

trap 'cleanup' EXIT
trap 'cleanup; exit 0' HUP INT TERM QUIT

mkdir -p -- "$SHARED_DIR"

# Один и тот же lock-файл используют все контейнеры.
exec 9>>"$LOCK_FILE"

CONTAINER_ID=$(make_container_id)

printf 'container_id=%s\n' "$CONTAINER_ID"
printf 'shared_dir=%s\n' "$SHARED_DIR"

while :; do
    CURRENT_FILE=$(reserve_file_name)
    FILE_SEQ=$((FILE_SEQ + 1))

    {
        printf 'CONTAINER_ID=%s\n' "$CONTAINER_ID"
        printf 'FILE_SEQ=%s\n' "$FILE_SEQ"
    } > "$CURRENT_FILE"

    sleep 1

    rm -f -- "$CURRENT_FILE"
    CURRENT_FILE=

    sleep 1
done
