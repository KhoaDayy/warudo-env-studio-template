// EnvHarness: editor-side tooling for the warudo-env-production workflow.
// Installed into <project>/Assets/EnvHarness/Editor (OUTSIDE every mod folder, never exported).
// Every entry point: EnvHarness.Api.Run(action, jsonArgs) -> json string.
// Reachable two ways: MCP custom tool "env_harness" (EnvHarnessMcpTool.cs) or Code Mode:
//   execute_code: return EnvHarness.Api.Run("audit", "{\"jobDir\":\"...\"}");
// Preservation rules enforced here: writes only inside the job's mod folder, the job dir, or the
// EnvHarness folder; deletes only GameObjects under the job root; never deletes assets.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace EnvHarness
{
    public static partial class Api
    {
        public const string Version = "1.0.0";

        public static string Run(string action, string json)
        {
            JObject a;
            try { a = string.IsNullOrWhiteSpace(json) ? new JObject() : JObject.Parse(json); }
            catch (Exception e) { return Err("bad json args: " + e.Message); }
            try
            {
                object r;
                switch ((action ?? "").Trim().ToLowerInvariant())
                {
                    case "version": r = new { version = Version, unity = Application.unityVersion, colorSpace = PlayerSettings.colorSpace.ToString(), pipeline = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline == null ? "BuiltIn" : UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline.GetType().Name }; break;
                    case "init_job": r = InitJob(a); break;
                    case "capture": r = Capture.Run(a); break;
                    case "board": r = Capture.Board(a); break;
                    case "audit": r = Audit.Run(a); break;
                    case "snapshot": r = Snapshots.Save(a); break;
                    case "restore": r = Snapshots.Restore(a); break;
                    case "list_snapshots": r = Snapshots.List(a); break;
                    case "import_model": r = Assets.ImportModel(a); break;
                    case "pbr_material": r = Assets.PbrMaterial(a); break;
                    case "lineup": r = Assets.Lineup(a); break;
                    case "place": r = Layout.Place(a); break;
                    case "remove": r = Layout.Remove(a); break;
                    case "set_static": r = Layout.SetStatic(a); break;
                    case "ensure_lighting_settings": r = Lighting.EnsureLightingSettings(a); break;
                    case "environment_settings": r = Lighting.EnvironmentSettings(a); break;
                    case "sky_dome": r = Lighting.SkyDome(a); break;
                    case "ensure_profile": r = Export.EnsureProfile(a); break;
                    case "build_mod": r = Export.Build(a); break;
                    case "restore_profile": r = Export.RestoreProfile(a); break;
                    default: return Err("unknown action '" + action + "'. actions: version, init_job, capture, board, audit, snapshot, restore, list_snapshots, import_model, pbr_material, lineup, place, remove, set_static, ensure_lighting_settings, environment_settings, sky_dome, ensure_profile, build_mod, restore_profile");
                }
                return JsonConvert.SerializeObject(new { ok = true, action, result = r }, Formatting.None, JsonSettings);
            }
            catch (Exception e) { return Err(action + ": " + e.GetType().Name + ": " + e.Message); }
        }

        internal static readonly JsonSerializerSettings JsonSettings = new JsonSerializerSettings { ReferenceLoopHandling = ReferenceLoopHandling.Ignore, NullValueHandling = NullValueHandling.Ignore };
        static string Err(string m) => JsonConvert.SerializeObject(new { ok = false, error = m });

        // ---------- job ----------
        public class Job
        {
            public string jobDir;      // absolute, outside Assets (e.g. <project>/EnvJobs/<envName>)
            public string envName;     // e.g. CozyLoft
            public string modFolder;   // "Assets/<EnvName>" - the ONLY asset folder this job writes
            public string rootName;    // scene root GameObject, default "ENV_<envName>"
            public float[] avatarSpot = { 0, 0, 0 };
            public float avatarFacingY = 0f;   // yaw of the avatar forward; 0 = faces +Z (camera in front, on +Z side)
        }

        internal static Job LoadJob(JObject a)
        {
            string dir = (string)a["jobDir"];
            if (string.IsNullOrEmpty(dir)) throw new Exception("jobDir is required");
            string p = Path.Combine(dir, "job.json");
            if (!File.Exists(p)) throw new Exception("job.json missing in " + dir + " (run init_job first)");
            var j = JsonConvert.DeserializeObject<Job>(File.ReadAllText(p));
            j.jobDir = dir;
            if (string.IsNullOrEmpty(j.rootName)) j.rootName = "ENV_" + j.envName;
            return j;
        }

        static object InitJob(JObject a)
        {
            string dir = (string)a["jobDir"]; string env = (string)a["envName"];
            if (string.IsNullOrEmpty(dir) || string.IsNullOrEmpty(env)) throw new Exception("jobDir and envName required");
            if (Path.GetFullPath(dir).StartsWith(Path.GetFullPath(Application.dataPath), StringComparison.OrdinalIgnoreCase))
                throw new Exception("jobDir must be OUTSIDE Assets/");
            string mod = (string)a["modFolder"] ?? ("Assets/" + env);
            if (!mod.StartsWith("Assets/")) throw new Exception("modFolder must start with Assets/");
            bool existed = AssetDatabase.IsValidFolder(mod);
            bool force = (bool?)a["allowExistingModFolder"] ?? false;
            string jp = Path.Combine(dir, "job.json");
            if (existed && !File.Exists(jp) && !force)
                throw new Exception("mod folder " + mod + " already exists and is not owned by this job; pick another envName (preservation rule)");
            Directory.CreateDirectory(dir);
            foreach (var sub in new[] { "art", "research", "staging", "captures", "reviews", "audit", "snapshots", "logs" }) Directory.CreateDirectory(Path.Combine(dir, sub));
            var job = File.Exists(jp) ? JsonConvert.DeserializeObject<Job>(File.ReadAllText(jp)) : new Job();
            job.jobDir = dir; job.envName = env; job.modFolder = mod; job.rootName = "ENV_" + env;
            if (a["avatarSpot"] is JArray spot) job.avatarSpot = spot.ToObject<float[]>();
            File.WriteAllText(jp, JsonConvert.SerializeObject(job, Formatting.Indented));
            EnsureFolder(mod);
            foreach (var sub in new[] { "Scenes", "Models", "Prefabs", "Materials", "Textures", "Shaders", "Environment", "VFX" }) EnsureFolder(mod + "/" + sub);
            // scene: <mod>/Environment.unity (Warudo requires the only scene in the mod folder be named Environment)
            string scenePath = mod + "/Environment.unity";
            bool sceneExisted = File.Exists(scenePath);
            if (!sceneExisted)
            {
                var prev = SceneManager.GetActiveScene();
                if (prev.isDirty && !string.IsNullOrEmpty(prev.path)) EditorSceneManager.SaveScene(prev); // never lose user edits
                var sc = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
                var root = new GameObject(job.rootName);
                foreach (var c in new[] { "Blockout", "Shell", "Props", "Foliage", "Lighting", "VFX", "Probes" }) new GameObject(c).transform.SetParent(root.transform, false);
                EditorSceneManager.SaveScene(sc, scenePath);
            }
            else if (SceneManager.GetActiveScene().path != scenePath)
            {
                var prev = SceneManager.GetActiveScene();
                if (prev.isDirty && !string.IsNullOrEmpty(prev.path)) EditorSceneManager.SaveScene(prev);
                EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
            }
            // copy harness shaders into the mod folder (shaders must live inside the mod)
            int copied = 0;
            string shSrc = "Assets/EnvHarness/Shaders";
            if (AssetDatabase.IsValidFolder(shSrc))
                foreach (var g in AssetDatabase.FindAssets("t:Shader", new[] { shSrc }))
                {
                    string sp = AssetDatabase.GUIDToAssetPath(g); string dp = mod + "/Shaders/" + Path.GetFileName(sp);
                    if (!File.Exists(dp)) { AssetDatabase.CopyAsset(sp, dp); copied++; }
                }
            AssetDatabase.SaveAssets();
            return new { job, scenePath, sceneCreated = !sceneExisted, modFolderExisted = existed, shadersCopied = copied };
        }

        // ---------- helpers ----------
        internal static void EnsureFolder(string path)
        {
            path = path.Replace('\\', '/').TrimEnd('/');
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path).Replace('\\', '/');
            EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        internal static void GuardWrite(Job job, string assetPath)
        {
            string p = assetPath.Replace('\\', '/');
            if (!(p.StartsWith(job.modFolder + "/") || p == job.modFolder))
                throw new Exception("preservation guard: refusing to write " + p + " outside mod folder " + job.modFolder);
        }

        internal static GameObject JobRoot(Job job, bool create = true)
        {
            var scene = SceneManager.GetActiveScene();
            var root = scene.GetRootGameObjects().FirstOrDefault(g => g.name == job.rootName);
            if (root == null && create) root = new GameObject(job.rootName);
            return root;
        }

        internal static Transform Group(Job job, string path)
        {
            var root = JobRoot(job).transform;
            if (string.IsNullOrEmpty(path)) return root;
            Transform t = root;
            foreach (var part in path.Split('/'))
            {
                var c = t.Find(part);
                if (c == null) { var g = new GameObject(part); g.transform.SetParent(t, false); c = g.transform; }
                t = c;
            }
            return t;
        }

        internal static Vector3 V3(JToken t, Vector3 d)
        {
            if (t == null || t.Type == JTokenType.Null) return d;
            if (t.Type == JTokenType.Float || t.Type == JTokenType.Integer) { float f = t.Value<float>(); return new Vector3(f, f, f); }
            var a = t.ToObject<float[]>(); return new Vector3(a[0], a[1], a[2]);
        }

        internal static Bounds RootBounds(GameObject root)
        {
            var rs = root.GetComponentsInChildren<Renderer>().Where(r => r.enabled && r.gameObject.activeInHierarchy && !(r is ParticleSystemRenderer)).ToArray();
            if (rs.Length == 0) return new Bounds(Vector3.zero, new Vector3(10, 4, 10));
            var b = rs[0].bounds; foreach (var r in rs) b.Encapsulate(r.bounds); return b;
        }

        internal static string Rel(string full) => full.Replace('\\', '/');
    }
}
