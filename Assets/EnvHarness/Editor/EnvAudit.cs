using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Profiling;
using UnityEngine.SceneManagement;

namespace EnvHarness
{
    // Technical audit of the job scene against Warudo environment-mod rules and profile budgets.
    // errors[] block export; warnings[] go to the technical reviewer.
    public static class Audit
    {
        public static object Run(JObject a)
        {
            var job = Api.LoadJob(a);
            string stage = (string)a["stage"] ?? "adhoc";
            var budget = a["budget"] as JObject ?? new JObject();
            int maxTris = (int?)budget["maxTris"] ?? 1200000;
            int maxMaterials = (int?)budget["maxMaterials"] ?? 150;
            int maxRealtimeLights = (int?)budget["maxRealtimeLights"] ?? 4;
            int maxTexMB = (int?)budget["maxTextureMB"] ?? 700;
            int maxTexSize = (int?)budget["maxTextureSize"] ?? 4096;

            var errors = new List<string>(); var warnings = new List<string>();
            var knownBudget = new[] { "maxTris", "maxMaterials", "maxRealtimeLights", "maxTextureMB", "maxTextureSize" };
            foreach (var bp in budget.Properties())   // a misspelt key used to be ignored silently
                if (!knownBudget.Contains(bp.Name)) warnings.Add("unknown budget key '" + bp.Name + "' ignored (known: " + string.Join(", ", knownBudget) + ")");
            var scene = SceneManager.GetActiveScene();
            string expectedScene = job.modFolder + "/Environment.unity";
            if (scene.path != expectedScene) errors.Add("active scene is '" + scene.path + "', expected " + expectedScene);
            var sceneGuids = AssetDatabase.FindAssets("t:Scene", new[] { job.modFolder });
            if (sceneGuids.Length != 1) errors.Add("mod folder must contain exactly one scene named Environment; found " + sceneGuids.Length + ": " + string.Join(", ", sceneGuids.Select(AssetDatabase.GUIDToAssetPath)));

            var roots = scene.GetRootGameObjects();
            var foreignRoots = roots.Where(r => r.name != job.rootName).Select(r => r.name).ToArray();
            if (foreignRoots.Length > 0) warnings.Add("objects outside job root: " + string.Join(", ", foreignRoots.Take(20)));

            var all = roots.SelectMany(r => r.GetComponentsInChildren<Transform>(true)).Select(t => t.gameObject).ToArray();
            var cams = all.Where(g => g.GetComponent<Camera>() != null).Select(g => g.name).ToArray();
            if (cams.Length > 1) errors.Add("more than one Camera in environment: " + string.Join(", ", cams));
            else if (cams.Length == 1) warnings.Add("environment contains a Camera (" + cams[0] + "); Warudo uses its own camera - remove unless intentional");

            // geometry
            long tris = 0, verts = 0; int renderers = 0, staticRenderers = 0, missingMesh = 0, noUv2Static = 0;
            var mats = new HashSet<Material>(); var badShaders = new Dictionary<string, int>(); var shaders = new Dictionary<string, int>();
            var negScale = new List<string>(); var missingMat = new List<string>();
            foreach (var r in all.SelectMany(g => g.GetComponents<Renderer>()))
            {
                if (!r.enabled || !r.gameObject.activeInHierarchy) continue;
                renderers++;
                Mesh m = null;
                if (r is MeshRenderer) { var mf = r.GetComponent<MeshFilter>(); m = mf ? mf.sharedMesh : null; if (m == null) missingMesh++; }
                else if (r is SkinnedMeshRenderer smr) m = smr.sharedMesh;
                if (m != null) { for (int s = 0; s < m.subMeshCount; s++) tris += m.GetIndexCount(s) / 3; verts += m.vertexCount; }
                bool isStatic = GameObjectUtility.GetStaticEditorFlags(r.gameObject).HasFlag(StaticEditorFlags.ContributeGI);
                if (isStatic) { staticRenderers++; if (m != null && (m.uv2 == null || m.uv2.Length == 0) && !(m.uv != null && m.uv.Length > 0 && HasGenerateUv2(m))) noUv2Static++; }
                var ls = r.transform.lossyScale; if (ls.x < 0 || ls.y < 0 || ls.z < 0) negScale.Add(Path(r.transform));
                foreach (var mat in r.sharedMaterials)
                {
                    if (mat == null) { missingMat.Add(Path(r.transform)); continue; }
                    mats.Add(mat);
                }
            }
            long texBytes = 0; int oversize = 0; var texSeen = new HashSet<Texture>(); var outsideDeps = new HashSet<string>();
            foreach (var mat in mats)
            {
                var sh = mat.shader; string sn = sh == null ? "<null>" : sh.name;
                shaders[sn] = shaders.TryGetValue(sn, out var c) ? c + 1 : 1;
                bool bad = sh == null || !sh.isSupported || sn.StartsWith("Universal Render Pipeline") || sn.StartsWith("HDRP") || sn.Contains("InternalErrorShader") || sn.StartsWith("Shader Graphs/");
                if (bad) badShaders[mat.name + " (" + sn + ")"] = 1;
                foreach (var pid in mat.GetTexturePropertyNameIDs())
                {
                    var t = mat.GetTexture(pid); if (t == null || !texSeen.Add(t)) continue;
                    texBytes += Profiler.GetRuntimeMemorySizeLong(t);
                    if (Mathf.Max(t.width, t.height) > maxTexSize) oversize++;
                }
                string mp = AssetDatabase.GetAssetPath(mat);
                if (!string.IsNullOrEmpty(mp) && !mp.StartsWith(job.modFolder + "/") && !mp.StartsWith("Resources/unity_builtin") && mp != "Library/unity default resources") outsideDeps.Add(mp);
            }
            // asset dependencies of the scene that live outside the mod folder
            if (!string.IsNullOrEmpty(scene.path))
                foreach (var d in AssetDatabase.GetDependencies(scene.path, true))
                    if (d != scene.path && d.StartsWith("Assets/") && !d.StartsWith(job.modFolder + "/") && !d.EndsWith(".cs")) outsideDeps.Add(d);
            if (badShaders.Count > 0) errors.Add("non-BiRP / unsupported / error shaders (render pink or black in Warudo): " + string.Join("; ", badShaders.Keys.Take(15)));
            if (outsideDeps.Count > 0) errors.Add("assets referenced from outside the mod folder (" + outsideDeps.Count + "): " + string.Join(", ", outsideDeps.Take(15)));
            if (missingMat.Count > 0) errors.Add("renderers with empty material slots: " + string.Join(", ", missingMat.Distinct().Take(10)));
            if (missingMesh > 0) errors.Add(missingMesh + " MeshRenderers without mesh");
            if (negScale.Count > 0) warnings.Add("negative scale (breaks batching/lightmaps): " + string.Join(", ", negScale.Take(10)));
            if (noUv2Static > 0) warnings.Add(noUv2Static + " static (ContributeGI) meshes without lightmap UV2");
            if (tris > maxTris) errors.Add("triangles " + tris + " > budget " + maxTris);
            if (mats.Count > maxMaterials) warnings.Add("materials " + mats.Count + " > budget " + maxMaterials);
            double texMB = texBytes / (1024.0 * 1024.0);
            if (texMB > maxTexMB) warnings.Add("texture memory " + texMB.ToString("0") + " MB > budget " + maxTexMB);
            if (oversize > 0) warnings.Add(oversize + " textures larger than " + maxTexSize);

            // scripts
            int missingScripts = all.Sum(g => GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(g));
            if (missingScripts > 0) errors.Add(missingScripts + " missing script references");
            var customScripts = all.SelectMany(g => g.GetComponents<MonoBehaviour>()).Where(mb => mb != null)
                .Select(mb => mb.GetType()).Where(t => !(t.Namespace ?? "").StartsWith("UnityEngine") && !(t.Namespace ?? "").StartsWith("Warudo"))
                .Select(t => t.FullName).Distinct().ToArray();
            if (customScripts.Length > 0) warnings.Add("custom MonoBehaviours (must obey Warudo mod limits: no UnityEditor/System.IO/Reflection at runtime): " + string.Join(", ", customScripts));
            var envSettings = all.Any(g => g.GetComponents<MonoBehaviour>().Any(mb => mb != null && mb.GetType().Name == "EnvironmentSettings"));
            if (!envSettings) warnings.Add("no EnvironmentSettings component (Warudo: add it and 'Copy from current environment settings' before export)");
            int prefabOverrides = all.Count(g => PrefabUtility.IsOutermostPrefabInstanceRoot(g) && PrefabUtility.HasPrefabInstanceAnyOverrides(g, false));

            // lights & lighting
            var lights = all.SelectMany(g => g.GetComponents<Light>()).Where(l => l.enabled && l.gameObject.activeInHierarchy).ToArray();
            int realtime = lights.Count(l => l.lightmapBakeType == LightmapBakeType.Realtime || l.lightmapBakeType == LightmapBakeType.Mixed);
            if (realtime > maxRealtimeLights) warnings.Add("realtime/mixed lights " + realtime + " > " + maxRealtimeLights);
            string dirMode = "n/a", lightmapper = "n/a"; bool hasLs = Lightmapping.TryGetLightingSettings(out var lsAsset);
            if (hasLs)
            {
                dirMode = lsAsset.directionalityMode.ToString(); lightmapper = lsAsset.lightmapper.ToString();
                if (lsAsset.bakedGI && lsAsset.directionalityMode != LightmapsMode.CombinedDirectional) errors.Add("Lighting > Directional Mode must be Directional for Warudo (is " + dirMode + ")");
                string lsp = AssetDatabase.GetAssetPath(lsAsset);
                if (!string.IsNullOrEmpty(lsp) && !lsp.StartsWith(job.modFolder + "/")) warnings.Add("LightingSettings asset lives outside mod folder: " + lsp);
            }
            var lightingAssets = AssetDatabase.FindAssets("t:LightingSettings", new[] { job.modFolder }).Length;
            if (lightingAssets > 1) errors.Add("more than one LightingSettings asset in mod folder (" + lightingAssets + ")");
            int lightmaps = LightmapSettings.lightmaps?.Length ?? 0;
            var probes = all.Count(g => g.GetComponent<ReflectionProbe>() != null);
            var lpg = all.Count(g => g.GetComponent<LightProbeGroup>() != null);

            var stats = new
            {
                renderers, staticRenderers, triangles = tris, vertices = verts, materials = mats.Count, textures = texSeen.Count, textureMB = Math.Round(texMB, 1),
                shaders, lights = lights.Length, realtimeOrMixedLights = realtime, lightmaps, directionalMode = dirMode, lightmapper,
                reflectionProbes = probes, lightProbeGroups = lpg, prefabInstancesWithOverrides = prefabOverrides, cameras = cams.Length,
                fog = RenderSettings.fog, ambientMode = RenderSettings.ambientMode.ToString(), skybox = RenderSettings.skybox ? RenderSettings.skybox.name : null,
                sceneDirty = scene.isDirty
            };
            var report = new { stage, ok = errors.Count == 0, errors, warnings, stats, budget = new { maxTris, maxMaterials, maxRealtimeLights, maxTexMB, maxTexSize } };
            string outp = System.IO.Path.Combine(job.jobDir, "audit", stage + ".json");
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(outp));
            File.WriteAllText(outp, JsonConvert.SerializeObject(report, Formatting.Indented, Api.JsonSettings));
            return report;
        }

        static bool HasGenerateUv2(Mesh m)
        {
            var p = AssetDatabase.GetAssetPath(m);
            return AssetImporter.GetAtPath(p) is ModelImporter mi && mi.generateSecondaryUV;
        }

        internal static string Path(Transform t) { var s = t.name; while (t.parent != null) { t = t.parent; s = t.name + "/" + s; } return s; }
    }
}
