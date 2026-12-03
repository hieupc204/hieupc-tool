#!/bin/sh
# Tạo lối tắt ~/<tên thư mục code> trỏ tới thư mục code đã gắn vào, để terminal mở ở home
# (giống máy thật) mà vẫn `cd Project` được ngay.
if [ -n "$WORKSPACE" ] && [ -d "$WORKSPACE" ]; then
  link="$HOME/$(basename "$WORKSPACE")"
  [ -e "$link" ] || ln -s "$WORKSPACE" "$link"
fi
exec "$@"
