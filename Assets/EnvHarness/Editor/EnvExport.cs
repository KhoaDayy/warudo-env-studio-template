using System;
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
    // Warudo Mod Tool (UMod) export. Adds/updates ONE profile for this job, remembers which profile was
    // active before, builds, verifies the .warudo file, and can restore the previous active profile.
    public static class Export
    {
        static UnityEngine.Object FindSettings(out string path)
        {
            var guid = AssetDatabase.FindAssets("t:ExportSettings").FirstOrDefault();
            if (guid == null) throw new Exception("Warudo ExportSettings asset not found. Open Warudo > Mod Settings once (creates it), then retry.");
            path = AssetDatabase.GUIDToAssetPath(guid);
            return AssetDatabase.LoadMainAssetAtPath(path);
        }

        // args: jobDir, modName, author, version, description, exportPath
        public static object EnsureProfile(JObject a)
        {
            var job = Api.LoadJob(a);
            var settings = FindSettings(out var sp);
            var so = new SerializedObject(settings);
            var profiles = so.FindProperty("exportProfiles");
            var active = so.FindProperty("activeProfile");
            if (profiles == null || active == null) throw new Exception("unexpected ExportSettings layout (no exportProfiles/activeProfile)");
            string modName = (string)a["modName"] ?? job.envName;
            string absAsset = Path.GetFullPath(job.modFolder).Replace('/', '\\');
            int idx = -1;
            for (int i = 0; i < profiles.arraySize; i++)
            {
                var p = profiles.GetArrayElementAtIndex(i);
                var ap = p.FindPropertyRelative("modAssetPath").stringValue ?? "";
                if (string.Equals(Path.GetFullPath(ap.Length == 0 ? "." : ap).TrimEnd('\\'), absAsset.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase) || p.FindPropertyRelative("modName").stringValue == modName) { idx = i; break; }
            }
            string statePath = Path.Combine(job.jobDir, "export_state.json");
            if (!File.Exists(statePath)) File.WriteAllText(statePath, JsonConvert.SerializeObject(new { previousActiveProfile = active.intValue, settingsPath = sp }));
            bool created = false;
            if (idx < 0) { profiles.arraySize++; idx = profiles.arraySize - 1; created = true; }
            var prof = profiles.GetArrayElementAtIndex(idx);
            prof.FindPropertyRelative("modName").stringValue = modName;
            prof.FindPropertyRelative("modAuthor").stringValue = (string)a["author"] ?? prof.FindPropertyRelative("modAuthor").stringValue;
            prof.FindPropertyRelative("modVersion").stringValue = (string)a["version"] ?? (created ? "0.1.0" : prof.FindPropertyRelative("modVersion").stringValue);
            prof.FindPropertyRelative("modDescription").stringValue = (string)a["description"] ?? prof.FindPropertyRelative("modDescription").stringValue;
            prof.FindPropertyRelative("modAssetPath").stringValue = absAsset;
            string exp = (string)a["exportPath"]; if (!string.IsNullOrEmpty(exp)) prof.FindPropertyRelative("modExportPath").stringValue = exp.Replace('\\', '/');
            if (created) { var rp = prof.FindPropertyRelative("referencePaths"); if (rp != null) rp.arraySize = 0; var icon = prof.FindPropertyRelative("modIcon"); if (icon != null) icon.objectReferenceValue = null; }
            active.intValue = idx;
            so.ApplyModifiedPropertiesWithoutUndo(); EditorUtility.SetDirty(settings); AssetDatabase.SaveAssets();
            return new { settings = sp, profileIndex = idx, created, modName, modAssetPath = absAsset, modExportPath = prof.FindPropertyRelative("modExportPath").stringValue };
        }

        // Pre-flight checks, save, then Warudo > Build Mod. Verifies the .warudo output is fresh.
        public static object Build(JObject a)
        {
            var job = Api.LoadJob(a);
            var settings = FindSettings(out var sp);
            var so = new SerializedObject(settings);
            var prof = so.FindProperty("exportProfiles").GetArrayElementAtIndex(so.FindProperty("activeProfile").intValue);
            string modName = prof.FindPropertyRelative("modName").stringValue, exp = prof.FindPropertyRelative("modExportPath").stringValue;
            if (!Path.GetFullPath(prof.FindPropertyRelative("modAssetPath").stringValue).TrimEnd('\\').Equals(Path.GetFullPath(job.modFolder).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                throw new Exception("active export profile is not this job's mod folder; run ensure_profile first");
            var scene = SceneManager.GetActiveScene();
            if (scene.isDirty) EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            string outFile = string.IsNullOrEmpty(exp) ? null : Path.Combine(exp, modName + ".warudo");
            DateTime before = outFile != null && File.Exists(outFile) ? File.GetLastWriteTimeUtc(outFile) : DateTime.MinValue;
            var t0 = DateTime.UtcNow;
            bool ok = EditorApplication.ExecuteMenuItem("Warudo/Build Mod");
            var secs = (DateTime.UtcNow - t0).TotalSeconds;
            bool fresh = outFile != null && File.Exists(outFile) && File.GetLastWriteTimeUtc(outFile) > before;
            return new { menuInvoked = ok, outFile, fresh, sizeMB = fresh ? Math.Round(new FileInfo(outFile).Length / 1048576.0, 1) : 0, seconds = Math.Round(secs, 1), note = fresh ? "built" : "build may be asynchronous or failed: poll read_console for 'BUILD SUCCEEDED' / errors, then re-check the file" };
        }

        public static object RestoreProfile(JObject a)
        {
            var job = Api.LoadJob(a);
            string statePath = Path.Combine(job.jobDir, "export_state.json");
            if (!File.Exists(statePath)) return new { restored = false };
            var st = JObject.Parse(File.ReadAllText(statePath));
            var settings = FindSettings(out var sp);
            var so = new SerializedObject(settings);
            so.FindProperty("activeProfile").intValue = (int)st["previousActiveProfile"];
            so.ApplyModifiedPropertiesWithoutUndo(); EditorUtility.SetDirty(settings); AssetDatabase.SaveAssets();
            return new { restored = true, activeProfile = (int)st["previousActiveProfile"] };
        }
    }
}
