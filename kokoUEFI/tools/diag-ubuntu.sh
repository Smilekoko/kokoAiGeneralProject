#!/usr/bin/env bash
# koko 诊断脚本 —— 在 Ubuntu 里运行：  sudo bash diag-ubuntu.sh
# 只读，不改任何配置。结果同时打印到屏幕并写入 /tmp/koko-diag.txt

set -u
OUT=/tmp/koko-diag.txt
: > "$OUT"

say() { echo "$@" | tee -a "$OUT"; }
run() {
  echo "\$ $*" | tee -a "$OUT"
  "$@" 2>&1 | tee -a "$OUT"
  echo | tee -a "$OUT"
}

say "=============================================="
say " koko 诊断报告   $(date '+%Y-%m-%d %H:%M:%S')"
say "=============================================="
say

say "== 1. 固件启动项（重点看 BootOrder 和 BootNext）=="
run sudo efibootmgr -v

say "== 2. BootNext 现在还在不在 =="
if sudo efibootmgr 2>/dev/null | grep -qi '^BootNext'; then
  say "仍然存在 -> 固件可能接受了写入但没有消费（被忽略）"
  sudo efibootmgr | grep -i '^BootNext' | tee -a "$OUT"
else
  say "不存在 -> 已被固件消费，说明 BootNext 生效了"
fi
say

say "== 3. Secure Boot =="
run sudo mokutil --sb-state

say "== 4. /etc/default/grub（去掉注释）=="
run grep -vE '^[[:space:]]*#|^[[:space:]]*$' /etc/default/grub

say "== 5. GRUB 环境块内容（saved_entry / next_entry）=="
run sudo grub-editenv list

say "== 6. grubenv 文件在哪 =="
run ls -l /boot/grub/grubenv /boot/efi/EFI/ubuntu/grubenv

say "== 7. 菜单项顺序（前 40 个）=="
run bash -c "grep -nE '^[[:space:]]*(menuentry|submenu)' /boot/grub/grub.cfg | head -40"

say "== 8. ESP 上的 ubuntu 目录 =="
run ls -l /boot/efi/EFI/ubuntu/

say "== 9. ESP 上的 stub grub.cfg =="
run cat /boot/efi/EFI/ubuntu/grub.cfg

say "== 10. 磁盘与文件系统 =="
run lsblk -f

say "=============================================="
say " 报告已写入 $OUT"
say " 把它整段复制回 Windows 那边即可"
say "=============================================="
