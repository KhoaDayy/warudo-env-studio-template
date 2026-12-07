using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace EnvHarness
{
    // Deterministic multi-view capture. Same views every round so reviewers compare like with like.
    // Writes <jobDir>/captures/<stage>/r<NN>/<view>.png + sheet.png + sheet_gray.png (+ compare.png)
    // and returns per-view image statistics (black / clipped / magenta-error-shader fractions).
    public static class Capture
    {
        public class View { public string name; public string auto; public float[] position; public float[] lookAt; public float fov = 50f; public bool ortho; public float orthoSize; }

        public static object Run(JObject a)
        {
            var job = Api.LoadJob(a);
            string stage = (string)a["stage"] ?? "adhoc";
            int round = (int?)a["round"] ?? 0;
            int w = (int?)a["width"] ?? 960, h = (int?)a["height"] ?? 540;
            bool avatarProxy = (bool?)a["avatarProxy"] ?? true;
            string[] only = a["views"] is JArray va ? va.ToObject<string[]>() : null;
            string outDir = Path.Combine(job.jobDir, "captures", stage, "r" + round.ToString("00"));
            Directory.CreateDirectory(outDir);

            var root = Api.JobRoot(job, false);
            Bounds b = root != null ? Api.RootBounds(root) : new Bounds(Vector3.zero, new Vector3(10, 4, 10));
            var views = LoadViews(job, b, (string)a["viewSet"]);
            if (only != null) views = views.Where(v => only.Contains(v.name)).ToList();

            GameObject proxy = null, light = null;
            if (avatarProxy) proxy = MakeAvatarProxy(job);
            if ((bool?)a["neutralLight"] ?? false)
            {   // temporary key light for stages before lighting exists (asset lineup, blockout)
                light = new GameObject("__EnvHarness_NeutralLight") { hideFlags = HideFlags.HideAndDontSave };
                var l = light.AddComponent<Light>(); l.type = LightType.Directional; l.intensity = 1.1f; l.shadows = LightShadows.Soft;
                light.transform.rotation = Quaternion.Euler(45, -35, 0);
                if ((bool?)a["neutralFill"] ?? false)
                {   // optional weak shadowless up-fill so down-facing surfaces (ceiling, undersides) show their albedo, not only the dim ambient ground colour
                    var fill = new GameObject("__EnvHarness_NeutralFill") { hideFlags = HideFlags.HideAndDontSave };
                    var fl = fill.AddComponent<Light>(); fl.type = LightType.Directional; fl.intensity = 0.35f; fl.shadows = LightShadows.None;
                    fill.transform.rotation = Quaternion.Euler(-60, 145, 0);
                    fill.transform.SetParent(light.transform, true);
                }
            }
            var shots = new List<object>(); var texs = new List<Texture2D>();
            try
            {
                foreach (var v in views)
                {
                    var tex = Render(job, v, b, w, h);
                    string file = Path.Combine(outDir, v.name + ".png");
                    File.WriteAllBytes(file, tex.EncodeToPNG());
                    shots.Add(new { view = v.name, file = Api.Rel(file), stats = Stats(tex) });
                    texs.Add(tex);
                }
            }
            finally { if (proxy != null) UnityEngine.Object.DestroyImmediate(proxy); if (light != null) UnityEngine.Object.DestroyImmediate(light); }

            string sheet = null, gray = null, compare = null;
            if (texs.Count > 0)
            {
                var s = Sheet(texs, 2);
                sheet = Path.Combine(outDir, "sheet.png"); File.WriteAllBytes(sheet, s.EncodeToPNG());
                var g = Gray(s); gray = Path.Combine(outDir, "sheet_gray.png"); File.WriteAllBytes(gray, g.EncodeToPNG());
                string refBoard = Path.Combine(job.jobDir, "art", "reference_board.png");
                if (File.Exists(refBoard))
                {
                    var rb = new Texture2D(2, 2); rb.LoadImage(File.ReadAllBytes(refBoard));
                    var c = SideBySide(rb, s); compare = Path.Combine(outDir, "compare.png"); File.WriteAllBytes(compare, c.EncodeToPNG());
                    UnityEngine.Object.DestroyImmediate(rb); UnityEngine.Object.DestroyImmediate(c);
                }
                UnityEngine.Object.DestroyImmediate(s); UnityEngine.Object.DestroyImmediate(g);
            }
            foreach (var t in texs) UnityEngine.Object.DestroyImmediate(t);
            var manifest = new { stage, round, sheetOrder = views.Select(v => v.name).ToArray(), sheetColumns = 2, shots, sheet = sheet == null ? null : Api.Rel(sheet), sheetGray = gray == null ? null : Api.Rel(gray), compare = compare == null ? null : Api.Rel(compare), sceneBounds = new { center = new[] { b.center.x, b.center.y, b.center.z }, size = new[] { b.size.x, b.size.y, b.size.z } } };
            File.WriteAllText(Path.Combine(outDir, "manifest.json"), JsonConvert.SerializeObject(manifest, Formatting.Indented));
            return manifest;
        }

        // views.json in jobDir overrides; otherwise the default rig (world-builder style 3 views + Warudo framings)
        static List<View> LoadViews(Api.Job job, Bounds b, string viewSet)
        {
            if (viewSet == "lineup") return new List<View> { new View { name = "lineup_front", auto = "lineup" }, new View { name = "lineup_back", auto = "lineup_back" } };
            string p = Path.Combine(job.jobDir, "views.json");
            List<View> vs = null;
            if (File.Exists(p)) { var o = JObject.Parse(File.ReadAllText(p)); vs = o["views"]?.ToObject<List<View>>(); }
            if (vs == null || vs.Count == 0)
                vs = new List<View> {
                    new View { name = "warudo_front", auto = "warudo_front" },
                    new View { name = "warudo_wide", auto = "warudo_wide" },
                    new View { name = "warudo_left", auto = "warudo_left" },
                    new View { name = "warudo_right", auto = "warudo_right" },
                    new View { name = "fl45", auto = "fl45" },
                    new View { name = "top", auto = "top" },
                };
            return vs;
        }

        static GameObject MakeAvatarProxy(Api.Job job)
        {
            // 1.60 m neutral capsule at the avatar spot: scale reference for reviewers.
            var go = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            go.name = "__EnvHarness_AvatarProxy"; go.hideFlags = HideFlags.HideAndDontSave;
            UnityEngine.Object.DestroyImmediate(go.GetComponent<Collider>());
            var s = job.avatarSpot ?? new float[] { 0, 0, 0 };
            go.transform.position = new Vector3(s[0], s[1] + 0.8f, s[2]);
            go.transform.localScale = new Vector3(0.45f, 0.8f, 0.3f);
            var m = new Material(Shader.Find("Standard")); m.color = new Color(0.55f, 0.55f, 0.58f); m.hideFlags = HideFlags.HideAndDontSave;
            go.GetComponent<Renderer>().sharedMaterial = m;
            return go;
        }

        static void Resolve(View v, Bounds b, Api.Job job, out Vector3 pos, out Vector3 look, out bool ortho, out float orthoSize, out float fov)
        {
            var s = job.avatarSpot ?? new float[] { 0, 0, 0 };
            var av = new Vector3(s[0], s[1], s[2]);
            ortho = v.ortho; orthoSize = v.orthoSize; fov = v.fov <= 0 ? 50 : v.fov;
            float diag = b.size.magnitude;
            // avatarFacingY = yaw of the avatar's forward. 0 = avatar faces +Z (Unity/Warudo default),
            // so the "Warudo" framings put the camera in front of the avatar along that forward.
            Vector3 fwd = Quaternion.Euler(0, job.avatarFacingY, 0) * Vector3.forward;
            switch (v.auto)
            {
                case "warudo_front": pos = av + fwd * 2.6f + Vector3.up * 1.45f; look = av + Vector3.up * 1.15f; fov = 40; break;
                case "warudo_wide": pos = av + fwd * 5.5f + Vector3.up * 1.7f; look = av + Vector3.up * 1.1f; fov = 50; break;
                case "warudo_left": pos = av + (Quaternion.Euler(0, -35, 0) * fwd) * 3.2f + Vector3.up * 1.5f; look = av + Vector3.up * 1.1f; fov = 45; break;
                case "warudo_right": pos = av + (Quaternion.Euler(0, 35, 0) * fwd) * 3.2f + Vector3.up * 1.5f; look = av + Vector3.up * 1.1f; fov = 45; break;
                case "fl45": pos = b.center + Quaternion.Euler(40, 225, 0) * Vector3.back * diag * 0.95f; look = b.center; fov = 50; break;
                case "fr45": pos = b.center + Quaternion.Euler(40, 315, 0) * Vector3.back * diag * 0.95f; look = b.center; fov = 50; break;
                case "lineup":
                {   // frames <root>/Lineup (normalization review): camera on +Z looking -Z, i.e. sees each asset's front (+Z)
                    var lt = Api.JobRoot(job, false)?.transform.Find("Lineup");
                    var lb = lt != null ? Api.RootBounds(lt.gameObject) : b;
                    fov = 30; float dist = Mathf.Max(lb.size.x * 0.5f / Mathf.Tan(Mathf.Deg2Rad * fov * 0.5f * 16f / 9f), lb.size.y / Mathf.Tan(Mathf.Deg2Rad * fov * 0.5f)) * 1.15f + lb.extents.z;
                    look = lb.center; pos = lb.center + new Vector3(0, lb.size.y * 0.25f, dist); break;
                }
                case "lineup_back":
                {
                    var lt = Api.JobRoot(job, false)?.transform.Find("Lineup");
                    var lb = lt != null ? Api.RootBounds(lt.gameObject) : b;
                    fov = 30; float dist = Mathf.Max(lb.size.x * 0.5f / Mathf.Tan(Mathf.Deg2Rad * fov * 0.5f * 16f / 9f), lb.size.y / Mathf.Tan(Mathf.Deg2Rad * fov * 0.5f)) * 1.15f + lb.extents.z;
                    look = lb.center; pos = lb.center + new Vector3(dist * 0.6f, lb.size.y * 0.6f, -dist * 0.8f); break;
                }
                case "top": ortho = true; orthoSize = Mathf.Max(b.size.x, b.size.z) * 0.575f; pos = b.center + Vector3.up * (b.size.y + 20f); look = b.center; break;
                default:
                    pos = v.position != null ? new Vector3(v.position[0], v.position[1], v.position[2]) : av + Vector3.forward * 3 + Vector3.up * 1.5f;
                    look = v.lookAt != null ? new Vector3(v.lookAt[0], v.lookAt[1], v.lookAt[2]) : av + Vector3.up * 1.1f; break;
            }
        }

        static Texture2D Render(Api.Job job, View v, Bounds b, int w, int h)
        {
            Resolve(v, b, job, out var pos, out var look, out var ortho, out var orthoSize, out var fov);
            var go = new GameObject("__EnvHarness_CaptureCam") { hideFlags = HideFlags.HideAndDontSave };
            var cam = go.AddComponent<Camera>();
            cam.transform.position = pos;
            var dir = look - pos;
            cam.transform.rotation = Mathf.Abs(Vector3.Dot(dir.normalized, Vector3.up)) > 0.99f ? Quaternion.LookRotation(dir, Vector3.forward) : Quaternion.LookRotation(dir, Vector3.up);
            cam.orthographic = ortho; if (ortho) cam.orthographicSize = orthoSize;
            cam.fieldOfView = fov; cam.nearClipPlane = 0.05f; cam.farClipPlane = 2000f;
            cam.clearFlags = CameraClearFlags.Skybox; cam.backgroundColor = Color.black;
            cam.allowHDR = true; cam.allowMSAA = true; cam.enabled = false;
            string pp = TryAddPostProcess(go);
            var desc = new RenderTextureDescriptor(w, h, RenderTextureFormat.ARGB32, 24) { sRGB = QualitySettings.activeColorSpace == ColorSpace.Linear, msaaSamples = 4 };
            var rt = RenderTexture.GetTemporary(desc);
            var prev = RenderTexture.active;
            try
            {
                cam.targetTexture = rt; cam.Render();
                RenderTexture.active = rt;
                var tex = new Texture2D(w, h, TextureFormat.RGB24, false);
                tex.ReadPixels(new Rect(0, 0, w, h), 0, 0); tex.Apply();
                return tex;
            }
            finally { RenderTexture.active = prev; cam.targetTexture = null; RenderTexture.ReleaseTemporary(rt); UnityEngine.Object.DestroyImmediate(go); }
        }

        static string TryAddPostProcess(GameObject go)
        {
            try
            {
                var t = Type.GetType("UnityEngine.Rendering.PostProcessing.PostProcessLayer, Unity.Postprocessing.Runtime");
                var rt = Type.GetType("UnityEngine.Rendering.PostProcessing.PostProcessResources, Unity.Postprocessing.Runtime");
                if (t == null || rt == null) return "none";
                bool anyVolume = UnityEngine.Object.FindObjectsOfType(Type.GetType("UnityEngine.Rendering.PostProcessing.PostProcessVolume, Unity.Postprocessing.Runtime")).Length > 0;
                if (!anyVolume) return "none";
                var guid = AssetDatabase.FindAssets("t:PostProcessResources").FirstOrDefault();
                if (guid == null) return "no-resources";
                var res = AssetDatabase.LoadAssetAtPath(AssetDatabase.GUIDToAssetPath(guid), rt);
                var layer = go.AddComponent(t);
                t.GetMethod("Init").Invoke(layer, new object[] { res });
                t.GetField("volumeLayer").SetValue(layer, (LayerMask)~0);
                t.GetField("volumeTrigger").SetValue(layer, go.transform);
                return "applied";
            }
            catch (Exception e) { return "error:" + e.Message; }
        }

        // Contact sheet from image files (reference board, asset thumbnail board). Labels are the file order in the returned list.
        // args: files:[...] | dir, out, cols, cellW, cellH
        public static object Board(JObject a)
        {
            string[] files = a["files"] is JArray fa ? fa.ToObject<string[]>() : Directory.GetFiles((string)a["dir"]).Where(f => f.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase) || f.EndsWith(".jpeg", StringComparison.OrdinalIgnoreCase)).OrderBy(f => f).ToArray();
            int cols = (int?)a["cols"] ?? 4, cw = (int?)a["cellW"] ?? 480, ch = (int?)a["cellH"] ?? 320;
            var cells = new List<Texture2D>(); var used = new List<string>();
            foreach (var f in files)
            {
                try { var t = new Texture2D(2, 2); if (!t.LoadImage(File.ReadAllBytes(f))) continue; float k = Mathf.Min(cw / (float)t.width, ch / (float)t.height); var s = Scale(t, Mathf.Max(1, (int)(t.width * k)), Mathf.Max(1, (int)(t.height * k))); UnityEngine.Object.DestroyImmediate(t);
                      var cell = new Texture2D(cw, ch, TextureFormat.RGB24, false); cell.SetPixels32(Enumerable.Repeat(new Color32(28, 28, 28, 255), cw * ch).ToArray()); cell.SetPixels((cw - s.width) / 2, (ch - s.height) / 2, s.width, s.height, s.GetPixels()); cell.Apply(); UnityEngine.Object.DestroyImmediate(s); cells.Add(cell); used.Add(f); }
                catch { }
            }
            if (cells.Count == 0) throw new Exception("no readable images");
            var sheet = Sheet(cells, Mathf.Min(cols, cells.Count));
            string outp = (string)a["out"]; Directory.CreateDirectory(Path.GetDirectoryName(outp));
            File.WriteAllBytes(outp, sheet.EncodeToPNG());
            foreach (var c in cells) UnityEngine.Object.DestroyImmediate(c); UnityEngine.Object.DestroyImmediate(sheet);
            return new { file = Api.Rel(outp), order = used.Select(Api.Rel).ToArray(), cols = Mathf.Min(cols, used.Count) };
        }

        internal static object Stats(Texture2D t)
        {
            var px = t.GetPixels32(); int n = px.Length; double sum = 0, sat = 0; int black = 0, white = 0, magenta = 0;
            var lum = new float[n];
            for (int i = 0; i < n; i++)
            {
                var c = px[i]; float r = c.r / 255f, g = c.g / 255f, bl = c.b / 255f;
                float l = 0.2126f * r + 0.7152f * g + 0.0722f * bl; lum[i] = l; sum += l;
                float mx = Mathf.Max(r, Mathf.Max(g, bl)), mn = Mathf.Min(r, Mathf.Min(g, bl)); sat += mx > 0 ? (mx - mn) / mx : 0;
                if (l < 0.03f) black++; if (l > 0.97f) white++;
                if (r > 0.85f && bl > 0.85f && g < 0.2f) magenta++;
            }
            Array.Sort(lum);
            return new { meanLum = Math.Round(sum / n, 3), p05 = Math.Round(lum[(int)(n * 0.05)], 3), p50 = Math.Round(lum[n / 2], 3), p95 = Math.Round(lum[(int)(n * 0.95)], 3), blackFrac = Math.Round((double)black / n, 3), clippedFrac = Math.Round((double)white / n, 3), magentaFrac = Math.Round((double)magenta / n, 4), meanSat = Math.Round(sat / n, 3) };
        }

        static Texture2D Sheet(List<Texture2D> ts, int cols)
        {
            int w = ts[0].width, h = ts[0].height, rows = (ts.Count + cols - 1) / cols, gap = 6;
            var s = new Texture2D(cols * w + (cols - 1) * gap, rows * h + (rows - 1) * gap, TextureFormat.RGB24, false);
            var fill = Enumerable.Repeat(new Color32(20, 20, 20, 255), s.width * s.height).ToArray(); s.SetPixels32(fill);
            for (int i = 0; i < ts.Count; i++)
            {
                int cx = i % cols, cy = rows - 1 - i / cols; // first view at top-left
                s.SetPixels(cx * (w + gap), cy * (h + gap), w, h, ts[i].GetPixels());
            }
            s.Apply(); return s;
        }

        static Texture2D Gray(Texture2D t)
        {
            var g = new Texture2D(t.width, t.height, TextureFormat.RGB24, false); var px = t.GetPixels32();
            for (int i = 0; i < px.Length; i++) { byte l = (byte)(0.2126f * px[i].r + 0.7152f * px[i].g + 0.0722f * px[i].b); px[i] = new Color32(l, l, l, 255); }
            g.SetPixels32(px); g.Apply(); return g;
        }

        static Texture2D SideBySide(Texture2D left, Texture2D right)
        {
            int h = right.height; int lw = Mathf.Max(1, (int)(left.width * (h / (float)left.height)));
            var ls = Scale(left, lw, h);
            var o = new Texture2D(lw + 8 + right.width, h, TextureFormat.RGB24, false);
            o.SetPixels32(Enumerable.Repeat(new Color32(20, 20, 20, 255), o.width * o.height).ToArray());
            o.SetPixels(0, 0, lw, h, ls.GetPixels()); o.SetPixels(lw + 8, 0, right.width, h, right.GetPixels()); o.Apply();
            UnityEngine.Object.DestroyImmediate(ls); return o;
        }

        internal static Texture2D Scale(Texture2D src, int w, int h)
        {
            var rt = RenderTexture.GetTemporary(w, h, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            var prev = RenderTexture.active; Graphics.Blit(src, rt); RenderTexture.active = rt;
            var t = new Texture2D(w, h, TextureFormat.RGB24, false); t.ReadPixels(new Rect(0, 0, w, h), 0, 0); t.Apply();
            RenderTexture.active = prev; RenderTexture.ReleaseTemporary(rt); return t;
        }
    }
}
