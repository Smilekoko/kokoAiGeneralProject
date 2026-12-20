using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace AdbScreenRecorder;

public static class ObsHelper
{
    public const string ProfileName = "ADB_Screen_Record";
    public const string CollectionName = "ADB_Screen_Record";

    public static bool IsObsRunning()
    {
        return Process.GetProcessesByName("obs64").Length > 0;
    }

    public static (bool Success, string Message) WriteObsConfig(string windowTitle, string outputDir, int fps = 60)
    {
        try
        {
            if (IsObsRunning())
            {
                return (false, "检测到 OBS Studio 正在运行，请先关闭 OBS 后再点击“一键配置 OBS 场景”，以免配置被覆盖。");
            }

            Directory.CreateDirectory(outputDir);

            var obsRoot = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "obs-studio");
            var profileDir = Path.Combine(obsRoot, "basic", "profiles", ProfileName);
            var scenesDir = Path.Combine(obsRoot, "basic", "scenes");

            Directory.CreateDirectory(profileDir);
            Directory.CreateDirectory(scenesDir);

            // 1. 写入 Profile (basic.ini): 1920x1080, MKV 防断电损坏, 输出目录指向 outputDir
            var obsFilePath = outputDir.Replace('\\', '/');
            var basicIni = $"""
                [General]
                Name={ProfileName}

                [Video]
                BaseCX=1920
                BaseCY=1080
                OutputCX=1920
                OutputCY=1080
                FPSType=0
                FPSCommon={fps}

                [Output]
                Mode=Simple

                [SimpleOutput]
                FilePath={obsFilePath}
                RecFormat2=mkv
                RecQuality=Small
                RecEncoder=x264
                """;

            File.WriteAllText(Path.Combine(profileDir, "basic.ini"), basicIni, new UTF8Encoding(false));

            // 2. 写入 Scene Collection JSON: 底层重启等待提示 + 上层 scrcpy 窗口捕获 (WGC method=2)
            var escapedTitle = EscapeObsWindowPart(windowTitle);
            var windowSpec = $"{escapedTitle}:SDL_app:scrcpy.exe";

            var sceneDoc = new Dictionary<string, object>
            {
                ["current_scene"] = "ADB主屏录屏",
                ["current_program_scene"] = "ADB主屏录屏",
                ["scene_order"] = new object[]
                {
                    new Dictionary<string, object> { ["name"] = "ADB主屏录屏" }
                },
                ["name"] = CollectionName,
                ["sources"] = new object[]
                {
                    new Dictionary<string, object>
                    {
                        ["prev_ver"] = 536870912,
                        ["name"] = "ADB主屏录屏",
                        ["uuid"] = "8f4405c2-43d1-4a3a-9d6a-010000000001",
                        ["id"] = "scene",
                        ["versioned_id"] = "scene",
                        ["settings"] = new Dictionary<string, object>
                        {
                            ["id_counter"] = 2,
                            ["custom_size"] = false,
                            ["items"] = new object[]
                            {
                                // 底层：重启/等待重连提示
                                new Dictionary<string, object>
                                {
                                    ["name"] = "等待重连提示",
                                    ["source_uuid"] = "8f4405c2-43d1-4a3a-9d6a-010000000002",
                                    ["visible"] = true,
                                    ["locked"] = false,
                                    ["rot"] = 0.0,
                                    ["scale_ref"] = new Dictionary<string, object> { ["x"] = 1920.0, ["y"] = 1080.0 },
                                    ["align"] = 5,
                                    ["bounds_type"] = 0,
                                    ["bounds_align"] = 0,
                                    ["bounds_crop"] = false,
                                    ["crop_left"] = 0,
                                    ["crop_top"] = 0,
                                    ["crop_right"] = 0,
                                    ["crop_bottom"] = 0,
                                    ["id"] = 1,
                                    ["group_item_backup"] = false,
                                    ["pos"] = new Dictionary<string, object> { ["x"] = 660.0, ["y"] = 500.0 },
                                    ["pos_rel"] = new Dictionary<string, object> { ["x"] = 0.0, ["y"] = 0.0 },
                                    ["scale"] = new Dictionary<string, object> { ["x"] = 1.0, ["y"] = 1.0 },
                                    ["scale_rel"] = new Dictionary<string, object> { ["x"] = 1.0, ["y"] = 1.0 },
                                    ["bounds"] = new Dictionary<string, object> { ["x"] = 0.0, ["y"] = 0.0 },
                                    ["bounds_rel"] = new Dictionary<string, object> { ["x"] = 0.0, ["y"] = 0.0 },
                                    ["scale_filter"] = "disable",
                                    ["blend_method"] = "default",
                                    ["blend_type"] = "normal",
                                    ["show_transition"] = new Dictionary<string, object> { ["duration"] = 0 },
                                    ["hide_transition"] = new Dictionary<string, object> { ["duration"] = 0 },
                                    ["private_settings"] = new Dictionary<string, object>()
                                },
                                // 上层：scrcpy 窗口捕获（铺满居中 1920x1080）
                                new Dictionary<string, object>
                                {
                                    ["name"] = "ADB设备主屏",
                                    ["source_uuid"] = "8f4405c2-43d1-4a3a-9d6a-010000000003",
                                    ["visible"] = true,
                                    ["locked"] = false,
                                    ["rot"] = 0.0,
                                    ["scale_ref"] = new Dictionary<string, object> { ["x"] = 1920.0, ["y"] = 1080.0 },
                                    ["align"] = 5,
                                    ["bounds_type"] = 2,
                                    ["bounds_align"] = 0,
                                    ["bounds_crop"] = false,
                                    ["crop_left"] = 0,
                                    ["crop_top"] = 0,
                                    ["crop_right"] = 0,
                                    ["crop_bottom"] = 0,
                                    ["id"] = 2,
                                    ["group_item_backup"] = false,
                                    ["pos"] = new Dictionary<string, object> { ["x"] = 0.0, ["y"] = 0.0 },
                                    ["pos_rel"] = new Dictionary<string, object> { ["x"] = 0.0, ["y"] = 0.0 },
                                    ["scale"] = new Dictionary<string, object> { ["x"] = 1.0, ["y"] = 1.0 },
                                    ["scale_rel"] = new Dictionary<string, object> { ["x"] = 1.0, ["y"] = 1.0 },
                                    ["bounds"] = new Dictionary<string, object> { ["x"] = 1920.0, ["y"] = 1080.0 },
                                    ["bounds_rel"] = new Dictionary<string, object> { ["x"] = 1920.0, ["y"] = 1080.0 },
                                    ["scale_filter"] = "disable",
                                    ["blend_method"] = "default",
                                    ["blend_type"] = "normal",
                                    ["show_transition"] = new Dictionary<string, object> { ["duration"] = 0 },
                                    ["hide_transition"] = new Dictionary<string, object> { ["duration"] = 0 },
                                    ["private_settings"] = new Dictionary<string, object>()
                                }
                            }
                        }
                    },
                    new Dictionary<string, object>
                    {
                        ["prev_ver"] = 536870912,
                        ["name"] = "等待重连提示",
                        ["uuid"] = "8f4405c2-43d1-4a3a-9d6a-010000000002",
                        ["id"] = "text_gdiplus",
                        ["versioned_id"] = "text_gdiplus_v3",
                        ["settings"] = new Dictionary<string, object>
                        {
                            ["text"] = "设备重启中 / 等待 ADB 自动重连...",
                            ["color"] = 4289374890,
                            ["font"] = new Dictionary<string, object>
                            {
                                ["face"] = "Microsoft YaHei UI",
                                ["flags"] = 0,
                                ["size"] = 42,
                                ["style"] = "Regular"
                            }
                        }
                    },
                    new Dictionary<string, object>
                    {
                        ["prev_ver"] = 536870912,
                        ["name"] = "ADB设备主屏",
                        ["uuid"] = "8f4405c2-43d1-4a3a-9d6a-010000000003",
                        ["id"] = "window_capture",
                        ["versioned_id"] = "window_capture",
                        ["settings"] = new Dictionary<string, object>
                        {
                            ["window"] = windowSpec,
                            ["priority"] = 0,
                            ["method"] = 2,
                            ["cursor"] = false,
                            ["client_area"] = true
                        }
                    }
                },
                ["transitions"] = Array.Empty<object>(),
                ["quick_transitions"] = Array.Empty<object>()
            };

            var json = JsonSerializer.Serialize(sceneDoc, new JsonSerializerOptions { WriteIndented = true });
            var scenePath = Path.Combine(scenesDir, $"{CollectionName}.json");
            File.WriteAllText(scenePath, json, new UTF8Encoding(false));

            // 3. 若是全新安装的 OBS，写入基础 user.ini（简体中文、跳过首次向导、默认加载本场景）
            var userIniPath = Path.Combine(obsRoot, "user.ini");
            if (!File.Exists(userIniPath))
            {
                var userIni = $"""
                    [General]
                    Language=zh-CN
                    FirstRun=true

                    [Basic]
                    Profile={ProfileName}
                    ProfileDir={ProfileName}
                    SceneCollection={CollectionName}
                    SceneCollectionFile={CollectionName}
                    """;
                File.WriteAllText(userIniPath, userIni, new UTF8Encoding(false));
            }

            return (true, $"OBS 场景与配置文件已生成：\n- 场景集合: {CollectionName}（已绑定窗口 {windowTitle}）\n- 录像格式: MKV（1920x1080 @ {fps}fps）\n- 保存目录: {outputDir}");
        }
        catch (Exception ex)
        {
            return (false, $"生成 OBS 配置失败: {ex.Message}");
        }
    }

    public static (bool Success, string Message) LaunchObs(string obsPath, bool autoStartRecording)
    {
        if (!File.Exists(obsPath))
        {
            return (false, "未找到 OBS Studio (obs64.exe)，请确认 OBS 已安装完成。");
        }

        try
        {
            var args = $"--collection \"{CollectionName}\" --profile \"{ProfileName}\" --disable-updater";
            if (autoStartRecording)
            {
                args += " --startrecording";
            }

            var psi = new ProcessStartInfo
            {
                FileName = obsPath,
                Arguments = args,
                WorkingDirectory = Path.GetDirectoryName(obsPath) ?? Environment.CurrentDirectory,
                UseShellExecute = true
            };
            Process.Start(psi);
            return (true, autoStartRecording ? "已启动 OBS Studio 并自动开始录制。" : "已启动 OBS Studio（已加载 ADB_Screen_Record 场景）。");
        }
        catch (Exception ex)
        {
            return (false, $"启动 OBS 失败: {ex.Message}");
        }
    }

    private static string EscapeObsWindowPart(string value)
    {
        return value.Replace("#", "#23").Replace(":", "#3A");
    }
}
