using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;

namespace EnvHarness
{
    // Batched placement: one MCP round trip places a whole layout. Deletes are restricted to the job root.
    public static class Layout
    {
        // args: jobDir, items:[{prefab:"Assets/<mod>/Prefabs/x.prefab"|"x", name, group:"Props/Desk", position:[x,y,z], rotation:[x,y,z]|yaw, scale:1|[x,y,z], snap:true, static:true}]
        public static object Place(JObject a)
        {
            var job = Api.LoadJob(a);
            var items = (JArray)a["items"] ?? throw new Exception("items required");
            Physics.SyncTransforms();
            var results = new List<object>();
            foreach (JObject it in items)
            {
                string pp = (string)it["prefab"];
                if (!pp.EndsWith(".prefab")) pp = job.modFolder + "/Prefabs/" + pp + ".prefab";
                var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(pp);
                if (prefab == null) { results.Add(new { error = "prefab not found: " + pp }); continue; }
                if (!pp.StartsWith(job.modFolder + "/")) { results.Add(new { error = "prefab outside mod folder (Warudo will not export it): " + pp }); continue; }
                var parent = Api.Group(job, (string)it["group"] ?? "Props");
                var go = (GameObject)PrefabUtility.InstantiatePrefab(prefab, parent);
                Undo.RegisterCreatedObjectUndo(go, "EnvHarness place");
                if (it["name"] != null) go.name = (string)it["name"];
                var pos = Api.V3(it["position"], Vector3.zero);
                var rotTok = it["rotation"] ?? it["yaw"];
                Vector3 rot = rotTok == null ? Vector3.zero : (rotTok.Type == JTokenType.Array ? Api.V3(rotTok, Vector3.zero) : new Vector3(0, rotTok.Value<float>(), 0));
                go.transform.rotation = Quaternion.Euler(rot);
                go.transform.localScale = Api.V3(it["scale"], Vector3.one);
                bool snap = (bool?)it["snap"] ?? true;
                if (snap)
                {
                    // raycast down onto colliders (blockout/shell must have colliders), ignoring this object
                    var own = go.GetComponentsInChildren<Collider>(); foreach (var c in own) c.enabled = false;
                    if (Physics.Raycast(new Vector3(pos.x, pos.y + 20f, pos.z), Vector3.down, out var hit, 60f, ~0, QueryTriggerInteraction.Ignore)) pos.y = hit.point.y;
                    foreach (var c in own) c.enabled = true;
                }
                go.transform.position = pos;
                if (snap) { var b = Api.RootBounds(go); go.transform.position += new Vector3(0, pos.y - b.min.y, 0); } // sit bottom exactly on surface
                if ((bool?)it["static"] ?? true) foreach (var t in go.GetComponentsInChildren<Transform>(true)) GameObjectUtility.SetStaticEditorFlags(t.gameObject, StaticEditorFlags.ContributeGI | StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccluderStatic | StaticEditorFlags.OccludeeStatic | StaticEditorFlags.ReflectionProbeStatic);
                var bb = Api.RootBounds(go);
                results.Add(new { name = go.name, path = Audit.Path(go.transform), position = new[] { go.transform.position.x, go.transform.position.y, go.transform.position.z }, size = new[] { bb.size.x, bb.size.y, bb.size.z } });
            }
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(UnityEngine.SceneManagement.SceneManager.GetActiveScene());
            return new { placed = results.Count, results };
        }

        // args: jobDir, paths:["Props/Desk_01", "Blockout"]  (relative to job root; job-created objects only)
        public static object Remove(JObject a)
        {
            var job = Api.LoadJob(a);
            var root = Api.JobRoot(job, false); if (root == null) return new { removed = 0 };
            int n = 0; var missing = new List<string>();
            foreach (var p in ((JArray)a["paths"]).Select(x => (string)x))
            {
                var t = root.transform.Find(p);
                if (t == null) { missing.Add(p); continue; }
                Undo.DestroyObjectImmediate(t.gameObject); n++;
            }
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(UnityEngine.SceneManagement.SceneManager.GetActiveScene());
            return new { removed = n, missing };
        }

        // args: jobDir, group:"Shell", flags:"gi|batching|occluder|occludee|reflection" | "none", recursive:true
        public static object SetStatic(JObject a)
        {
            var job = Api.LoadJob(a);
            var g = Api.Group(job, (string)a["group"]);
            string f = ((string)a["flags"] ?? "gi|batching|occluder|occludee|reflection").ToLowerInvariant();
            StaticEditorFlags flags = 0;
            if (f.Contains("gi")) flags |= StaticEditorFlags.ContributeGI;
            if (f.Contains("batching")) flags |= StaticEditorFlags.BatchingStatic;
            if (f.Contains("occluder")) flags |= StaticEditorFlags.OccluderStatic;
            if (f.Contains("occludee")) flags |= StaticEditorFlags.OccludeeStatic;
            if (f.Contains("reflection")) flags |= StaticEditorFlags.ReflectionProbeStatic;
            int n = 0; foreach (var t in g.GetComponentsInChildren<Transform>(true)) { GameObjectUtility.SetStaticEditorFlags(t.gameObject, flags); n++; }
            return new { group = Audit.Path(g), objects = n, flags = flags.ToString() };
        }
    }
}
