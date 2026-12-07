using System;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine.SceneManagement;

namespace EnvHarness
{
    // Checkpoints of the job scene, stored OUTSIDE Assets (<jobDir>/snapshots). Restore = copy back + reopen.
    public static class Snapshots
    {
        static string ScenePath(Api.Job j) => j.modFolder + "/Environment.unity";

        public static object Save(JObject a)
        {
            var job = Api.LoadJob(a);
            string label = Safe((string)a["label"] ?? "snap");
            var scene = SceneManager.GetActiveScene();
            if (scene.path != ScenePath(job)) throw new Exception("active scene is not the job scene");
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            string dst = Path.Combine(job.jobDir, "snapshots", label + ".unity");
            Directory.CreateDirectory(Path.GetDirectoryName(dst));
            File.Copy(scene.path, dst, true);
            return new { label, file = Api.Rel(dst), bytes = new FileInfo(dst).Length };
        }

        public static object Restore(JObject a)
        {
            var job = Api.LoadJob(a);
            string label = Safe((string)a["label"]);
            string src = Path.Combine(job.jobDir, "snapshots", label + ".unity");
            if (!File.Exists(src)) throw new Exception("no snapshot " + label);
            // keep the state we are leaving, so a restore is itself reversible
            var cur = SceneManager.GetActiveScene();
            if (cur.path == ScenePath(job)) { EditorSceneManager.SaveScene(cur); File.Copy(cur.path, Path.Combine(job.jobDir, "snapshots", "_before_restore_" + label + ".unity"), true); }
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            File.Copy(src, ScenePath(job), true);
            AssetDatabase.ImportAsset(ScenePath(job), ImportAssetOptions.ForceUpdate);
            EditorSceneManager.OpenScene(ScenePath(job), OpenSceneMode.Single);
            return new { restored = label };
        }

        public static object List(JObject a)
        {
            var job = Api.LoadJob(a);
            string d = Path.Combine(job.jobDir, "snapshots");
            if (!Directory.Exists(d)) return new string[0];
            return Directory.GetFiles(d, "*.unity").Select(f => new { label = Path.GetFileNameWithoutExtension(f), time = File.GetLastWriteTime(f).ToString("s") }).ToArray();
        }

        static string Safe(string s) { if (string.IsNullOrEmpty(s)) throw new Exception("label required"); return new string(s.Select(c => char.IsLetterOrDigit(c) || c == '-' || c == '_' ? c : '_').ToArray()); }
    }
}
