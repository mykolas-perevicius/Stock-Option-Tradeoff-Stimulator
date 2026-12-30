#!/bin/sh
# Run in a disposable Alpine Caddy container with the tests folder mounted at /bench.
set -eu
apk add --no-cache qemu-system-x86_64 linux-virt busybox-static cpio go
mkdir -p /guest/bin /guest/dev /guest/tmp /guest/root /guest/sys /guest/proc /guest/etc
cd /guest
CGO_ENABLED=0 go build -o load /bench/load.go
cp /bin/busybox.static bin/busybox
cp /usr/bin/caddy bin/
cp /bench/guest-init init
chmod +x init
find . | cpio -o -H newc >/tmp/fs
exec qemu-system-x86_64 -cpu max -m 2048 -smp 2 -nographic -no-reboot -nic none \
  -kernel /boot/vmlinuz-virt -initrd /tmp/fs -append 'console=ttyS0 quiet panic=1'
