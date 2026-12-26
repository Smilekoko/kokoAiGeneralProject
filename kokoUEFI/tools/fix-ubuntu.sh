#!/bin/bash
# =====================================================================
#  koko 启动切换器 · Ubuntu 侧一次性配置
#
#  做两件事：
#    1. 把 Windows 设为固件的第一启动项 —— 平时开机直接进 Windows，
#       不再每次都先经过 GRUB。
#    2. 把 GRUB 的默认项设为 Ubuntu —— 这样当 Windows 里的工具把
#       "下一次启动"指到 Ubuntu 时，GRUB 不会再把你送回 Windows。
#
#  用法：  sudo bash fix-ubuntu.sh
#  回滚：  末尾会打印回滚命令，备份在 /etc/default/grub.koko.bak
# =====================================================================

set -u
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行。"
  exit 1
fi

echo "== 1/3 读取启动项 =="
BOOT=$(efibootmgr | sed -n 's/^BootOrder:[[:space:]]*//p' | tr -d ' \r')
WIN=$(efibootmgr | grep -i 'Windows Boot Manager' | sed -E 's/^Boot([0-9A-Fa-f]{4}).*/\1/' | head -1)
UBU=$(efibootmgr | grep -i 'ubuntu' | sed -E 's/^Boot([0-9A-Fa-f]{4}).*/\1/' | head -1)
echo "   原顺序 : $BOOT"
echo "   Windows: ${WIN:-未找到}   Ubuntu: ${UBU:-未找到}"

if [ -z "$WIN" ]; then
  echo "!! 找不到 Windows 启动项，已中止（没有做任何修改）"
  exit 2
fi

if [ -z "$BOOT" ]; then
  echo "!! 读取 BootOrder 失败，已中止（避免把其它启动项弄丢）"
  exit 2
fi

echo "== 2/3 把 Windows 设为第一启动项 =="
efibootmgr -a "$WIN" >/dev/null 2>&1 || true

NEW="$WIN"
for e in $(echo "$BOOT" | tr ',' ' '); do
  [ "$e" = "$WIN" ] || NEW="$NEW,$e"
done

if efibootmgr -o "$NEW" >/dev/null 2>&1; then
  echo "   新顺序 : $NEW"
else
  echo "   !! 写入启动顺序失败，固件可能拒绝。继续处理 GRUB。"
fi

echo "== 3/3 把 GRUB 默认项设为 Ubuntu =="
TITLE=$(grep '^menuentry' /boot/grub/grub.cfg 2>/dev/null \
        | grep -i ubuntu | head -1 \
        | sed -E "s/^menuentry '([^']*)'.*/\1/")

if [ -z "$TITLE" ]; then
  echo "!! 在 /boot/grub/grub.cfg 里找不到 Ubuntu 菜单项，已中止（未修改 GRUB）"
  exit 3
fi
echo "   菜单项 : $TITLE"

cp -a /etc/default/grub /etc/default/grub.koko.bak
sed -i -E "s|^[[:space:]]*#?[[:space:]]*GRUB_DEFAULT=.*|GRUB_DEFAULT=\"$TITLE\"|" /etc/default/grub
grep -q '^GRUB_DEFAULT=' /etc/default/grub || echo "GRUB_DEFAULT=\"$TITLE\"" >> /etc/default/grub
sed -i -E "s|^[[:space:]]*#?[[:space:]]*GRUB_SAVEDEFAULT=.*|GRUB_SAVEDEFAULT=false|" /etc/default/grub

if ! update-grub; then
  echo "!! update-grub 失败，正在回滚 /etc/default/grub"
  cp -a /etc/default/grub.koko.bak /etc/default/grub
  update-grub
  exit 4
fi

if grep -qF "set default=\"$TITLE\"" /boot/grub/grub.cfg; then
  echo "   校验通过：GRUB 默认项 = $TITLE"
else
  echo "   !! 校验失败：生成的 grub.cfg 里没看到预期默认项，请把这段输出发给我"
fi

echo
echo "============================================================="
echo " 完成。以后："
echo "   · 平时开机              → 直接进 Windows（不再先弹 GRUB 菜单）"
echo "   · Windows 里点「下次进 Ubuntu」→ 重启进 Ubuntu，只生效一次"
echo "   · 想临时选系统          → 开机时按 F8 进主板的启动菜单"
echo "============================================================="
echo " 回滚（需要时整段复制执行）："
echo "   sudo cp /etc/default/grub.koko.bak /etc/default/grub"
echo "   sudo update-grub"
echo "   sudo efibootmgr -o $BOOT"
echo "============================================================="
