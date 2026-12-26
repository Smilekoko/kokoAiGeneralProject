# 修复：让「下次重启进 Ubuntu」真正生效

## 先说结论

要改**两个地方**，都只需要在 Ubuntu 里做**一次**：

| # | 改什么 | 为什么 |
|---|---|---|
| 1 | 把 Windows 设为固件第一启动项 | 现在固件每次都先起 GRUB。把 Windows 提到最前，平时开机就直接进 Windows，不再绕 GRUB |
| 2 | 把 GRUB 默认项设为 Ubuntu | GRUB 现在默认选 Windows，所以每次被送进 GRUB 又回到 Windows。既然以后只有"要去 Ubuntu"时才会进 GRUB，那它默认进 Ubuntu 才对 |

改完之后：

```
平时开机                → 直接进 Windows（快，没有菜单）
Windows 里点一下        → 下次重启进 Ubuntu（一次性）
开机按 F8               → 主板的启动菜单，想临时选谁选谁
```

---

## 操作：复制这一整段，粘贴到 Ubuntu 终端

```bash
sudo bash -s <<'KOKO'
set -u
echo "== 1/3 读取启动项 =="
BOOT=$(efibootmgr | sed -n 's/^BootOrder:[[:space:]]*//p' | tr -d ' \r')
WIN=$(efibootmgr | grep -i 'Windows Boot Manager' | sed -E 's/^Boot([0-9A-Fa-f]{4}).*/\1/' | head -1)
UBU=$(efibootmgr | grep -i 'ubuntu' | sed -E 's/^Boot([0-9A-Fa-f]{4}).*/\1/' | head -1)
echo "   原顺序 : $BOOT"
echo "   Windows: ${WIN:-未找到}   Ubuntu: ${UBU:-未找到}"
[ -z "$WIN" ] && { echo "!! 找不到 Windows 启动项，已中止"; exit 2; }
[ -z "$BOOT" ] && { echo "!! 读取 BootOrder 失败，已中止"; exit 2; }

echo "== 2/3 把 Windows 设为第一启动项 =="
efibootmgr -a "$WIN" >/dev/null 2>&1 || true
NEW="$WIN"
for e in $(echo "$BOOT" | tr ',' ' '); do [ "$e" = "$WIN" ] || NEW="$NEW,$e"; done
efibootmgr -o "$NEW" >/dev/null 2>&1 && echo "   新顺序 : $NEW" || echo "   !! 写入启动顺序失败"

echo "== 3/3 把 GRUB 默认项设为 Ubuntu =="
TITLE=$(grep '^menuentry' /boot/grub/grub.cfg 2>/dev/null | grep -i ubuntu | head -1 | sed -E "s/^menuentry '([^']*)'.*/\1/")
[ -z "$TITLE" ] && { echo "!! 找不到 Ubuntu 菜单项，已中止"; exit 3; }
echo "   菜单项 : $TITLE"
cp -a /etc/default/grub /etc/default/grub.koko.bak
sed -i -E "s|^[[:space:]]*#?[[:space:]]*GRUB_DEFAULT=.*|GRUB_DEFAULT=\"$TITLE\"|" /etc/default/grub
grep -q '^GRUB_DEFAULT=' /etc/default/grub || echo "GRUB_DEFAULT=\"$TITLE\"" >> /etc/default/grub
sed -i -E "s|^[[:space:]]*#?[[:space:]]*GRUB_SAVEDEFAULT=.*|GRUB_SAVEDEFAULT=false|" /etc/default/grub
update-grub
grep -qF "set default=\"$TITLE\"" /boot/grub/grub.cfg && echo "   校验通过" || echo "   !! 校验失败，请把输出发给我"

echo
echo "完成。回滚命令："
echo "  sudo cp /etc/default/grub.koko.bak /etc/default/grub && sudo update-grub && sudo efibootmgr -o $BOOT"
KOKO
```

正常输出大概长这样：

```
== 1/3 读取启动项 ==
   原顺序 : 0003,0000,0001
   Windows: 0000   Ubuntu: 0003
== 2/3 把 Windows 设为第一启动项 ==
   新顺序 : 0000,0003,0001
== 3/3 把 GRUB 默认项设为 Ubuntu ==
   菜单项 : Ubuntu
   校验通过
```

看到 `校验通过` 就成功了。

---

## 改完之后怎么用

1. 重启，确认**直接进 Windows**、不再弹 GRUB 菜单；
2. 打开 `dist\win\koko-bootnext.exe`，选 `ubuntu`，点「仅下一次重启进入所选系统」；
3. 重启 —— 这次应该进 Ubuntu；
4. 再重启一次 —— 自动回到 Windows。

第 2 步如果报「访问被拒绝」，说明这块固件不支持 `BootNext`，那就只能用 F8 手动选，或者回到启动管理器方案。

---

## 回滚

```bash
sudo cp /etc/default/grub.koko.bak /etc/default/grub
sudo update-grub
sudo efibootmgr -o <上面打印的"原顺序">
```

两处都会恢复到改之前。

---

## 这个改动的性质

- **不动分区、不动引导文件、不删任何东西**，只改两个配置项；
- 最坏情况是"开机进错了系统"，按 F8 选另一个即可，不会变砖；
- 如果 `efibootmgr -o` 被固件拒绝（少见），第 1 步不会生效，但第 2 步仍然会做——那时 GRUB 默认变成了 Ubuntu，而你平时开机还是会看到 GRUB。这种情况下把上面回滚命令里的 `update-grub` 那行执行掉，就回到原样。
