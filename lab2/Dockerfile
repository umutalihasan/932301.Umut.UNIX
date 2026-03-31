FROM fedora:latest

# Устанавливаем утилиты:
# - util-linux содержит команду flock
# - coreutils нужен для базовых команд shell
RUN dnf install -y \
    util-linux \
    coreutils && \
    dnf clean all

# Рабочая директория
WORKDIR /app

# Копируем скрипт
COPY entrypoint.sh /app/entrypoint.sh

# Делаем скрипт исполняемым
RUN chmod +x /app/entrypoint.sh

# Общий том будет монтироваться в /shared
VOLUME ["/shared"]

# По умолчанию запускаем скрипт
CMD ["/app/entrypoint.sh"]
