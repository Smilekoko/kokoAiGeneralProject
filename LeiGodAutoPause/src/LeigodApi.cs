using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace LeiGodAutoPause
{
    public class ApiResult
    {
        public int Code = -1;
        public string Msg = "";
        public Dictionary<string, object> Data;

        public bool Ok
        {
            get { return Code == 0; }
        }

        public bool TokenExpired
        {
            get
            {
                return Code == 400006
                    || Code == 400007
                    || Code == 400008
                    || Code == 400816
                    || Code == 400334
                    || Code == 400027;
            }
        }

        public bool AlreadyPaused
        {
            get { return Code == 400803; }
        }
    }

    /// <summary>雷神官网 Web API 的最小封装。</summary>
    public static class LeigodApi
    {
        private const string SignKey = "5C5A639C20665313622F51E93E3F2783";
        private const int CodeOk = 0;

        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        public static string BaseUrl = "https://webapi.leigod.com";

        static LeigodApi()
        {
            try
            {
                // 老系统默认可能还是 TLS 1.0，这里强制用 TLS 1.2
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
            }
            catch
            {
            }
        }

        public static string Md5Hex(string text)
        {
            using (MD5 md5 = MD5.Create())
            {
                byte[] hash = md5.ComputeHash(Encoding.UTF8.GetBytes(text));
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash)
                {
                    sb.Append(b.ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private static Dictionary<string, object> Sign(Dictionary<string, object> parameters)
        {
            Dictionary<string, object> merged = new Dictionary<string, object>();
            foreach (KeyValuePair<string, object> pair in parameters)
            {
                merged[pair.Key] = pair.Value;
            }
            merged["ts"] = ((long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds)
                .ToString();

            List<string> keys = new List<string>(merged.Keys);
            keys.Sort(StringComparer.Ordinal);

            StringBuilder sb = new StringBuilder();
            foreach (string key in keys)
            {
                if (sb.Length > 0)
                {
                    sb.Append("&");
                }
                sb.Append(key).Append("=").Append(merged[key]);
            }
            sb.Append("&key=").Append(SignKey);

            merged["sign"] = Md5Hex(sb.ToString());
            return merged;
        }

        public static string GetString(Dictionary<string, object> data, string key)
        {
            if (data == null)
            {
                return "";
            }
            object value;
            if (!data.TryGetValue(key, out value) || value == null)
            {
                return "";
            }
            return Convert.ToString(value);
        }

        public static int GetInt(Dictionary<string, object> data, string key)
        {
            int parsed;
            if (int.TryParse(GetString(data, key), out parsed))
            {
                return parsed;
            }
            return 0;
        }

        public static long GetLong(Dictionary<string, object> data, string key)
        {
            long parsed;
            if (long.TryParse(GetString(data, key), out parsed))
            {
                return parsed;
            }
            return 0;
        }

        private static ApiResult Post(string path, Dictionary<string, object> payload, int timeoutMs)
        {
            ApiResult result = new ApiResult();
            string text = null;
            int httpStatus = 0;

            try
            {
                string url = BaseUrl.TrimEnd('/') + path;
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
                request.Method = "POST";
                request.ContentType = "application/json";
                request.Accept = "*/*";
                request.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
                request.Headers["Accept-Language"] = "zh-CN,zh;q=0.9";
                request.Referer = "https://www.leigod.com/";
                request.Headers["Origin"] = "https://www.leigod.com";
                request.Timeout = timeoutMs;
                request.ReadWriteTimeout = timeoutMs;
                request.KeepAlive = false;

                byte[] body = Encoding.UTF8.GetBytes(Serializer.Serialize(payload));
                request.ContentLength = body.Length;
                using (Stream stream = request.GetRequestStream())
                {
                    stream.Write(body, 0, body.Length);
                }

                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (Stream stream = response.GetResponseStream())
                using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                {
                    httpStatus = (int)response.StatusCode;
                    text = reader.ReadToEnd();
                }
            }
            catch (WebException we)
            {
                if (we.Response != null)
                {
                    try
                    {
                        using (Stream stream = we.Response.GetResponseStream())
                        using (StreamReader reader = new StreamReader(stream, Encoding.UTF8))
                        {
                            text = reader.ReadToEnd();
                        }
                        HttpWebResponse errorResponse = we.Response as HttpWebResponse;
                        if (errorResponse != null)
                        {
                            httpStatus = (int)errorResponse.StatusCode;
                        }
                    }
                    catch
                    {
                    }
                }
                if (string.IsNullOrEmpty(text))
                {
                    result.Code = -1;
                    result.Msg = "网络请求失败：" + we.Message;
                    return result;
                }
            }
            catch (Exception ex)
            {
                result.Code = -1;
                result.Msg = "网络请求失败：" + ex.Message;
                return result;
            }

            if (string.IsNullOrEmpty(text))
            {
                result.Code = -1;
                result.Msg = "接口返回为空（HTTP " + httpStatus + "）";
                return result;
            }

            try
            {
                Dictionary<string, object> root = Serializer.Deserialize<Dictionary<string, object>>(text);
                if (root == null)
                {
                    result.Code = -1;
                    result.Msg = "接口返回格式不对（HTTP " + httpStatus + "）";
                    return result;
                }
                result.Code = GetInt(root, "code");
                result.Msg = GetString(root, "msg");
                result.Data = root.ContainsKey("data") ? root["data"] as Dictionary<string, object> : null;
                return result;
            }
            catch
            {
                string snippet = text.Replace("\r", " ").Replace("\n", " ");
                if (snippet.Length > 120)
                {
                    snippet = snippet.Substring(0, 120);
                }
                result.Code = -1;
                result.Msg = "接口返回了网页而不是数据（HTTP " + httpStatus + "），多半被风控拦了：" + snippet;
                return result;
            }
        }

        public static ApiResult GetUserInfo(string token)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["account_token"] = token;
            return Post("/api/user/info", payload, 10000);
        }

        public static ApiResult Pause(string token, string lang)
        {
            return Pause(token, lang, 8000);
        }

        /// <summary>关机 / 睡眠前用更短的超时，别拖住系统</summary>
        public static ApiResult Pause(string token, string lang, int timeoutMs)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["account_token"] = token;
            payload["lang"] = string.IsNullOrEmpty(lang) ? "zh_CN" : lang;
            return Post("/api/user/pause", payload, timeoutMs);
        }

        public static ApiResult LoginWithPassword(string phone, string password, string lang)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["username"] = phone;
            payload["password"] = Md5Hex(password);
            payload["user_type"] = "0";
            payload["src_channel"] = "guanwang";
            payload["code"] = "";
            payload["country_code"] = "86";
            payload["lang"] = string.IsNullOrEmpty(lang) ? "zh_CN" : lang;
            payload["os_type"] = 4;

            ApiResult result = Post("/api/auth/login/v1", Sign(payload), 15000);
            if (result.Code == CodeOk)
            {
                result.Data = ExtractLoginInfo(result.Data);
            }
            return result;
        }

        public static ApiResult SendSmsCode(string phone)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["phone"] = phone;
            payload["country_code"] = 86;
            payload["state"] = 4;
            return Post("/tools/smscode", payload, 10000);
        }

        public static ApiResult LoginWithSms(string phone, string smsKey, string smsCode, string lang)
        {
            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["country_code"] = 86;
            payload["mobile_num"] = phone;
            payload["smscode_key"] = smsKey;
            payload["smscode"] = smsCode;
            payload["code"] = "";
            payload["password"] = "";
            payload["refer_code"] = "";
            payload["lang"] = string.IsNullOrEmpty(lang) ? "zh_CN" : lang;

            ApiResult result = Post("/api/auth/login/code", payload, 15000);
            if (result.Code == CodeOk)
            {
                result.Data = ExtractLoginInfo(result.Data);
            }
            return result;
        }

        private static Dictionary<string, object> ExtractLoginInfo(Dictionary<string, object> data)
        {
            if (data == null)
            {
                return null;
            }
            object loginInfo;
            if (data.TryGetValue("login_info", out loginInfo))
            {
                return loginInfo as Dictionary<string, object>;
            }
            return null;
        }
    }
}
