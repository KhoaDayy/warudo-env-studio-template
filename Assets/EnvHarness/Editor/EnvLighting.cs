using System;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace EnvHarness
{
    public static class Lighting
    {
        // One LightingSettings asset inside the mod folder, Directional lightmaps (Warudo requirement).
        // args: jobDir, lightmapper:"gpu"|"cpu", texelsPerUnit, maxSize, indirectSamples, directSamples, bounces, ao(bool)
        public static object EnsureLightingSettings(JObject a)
        {
            var job = Api.LoadJob(a);
            string path = job.modFolder + "/Environment/EnvLighting.lighting";
            var ls = AssetDatabase.LoadAssetAtPath<LightingSettings>(path);
            bool created = false;
            if (ls == null) { ls = new LightingSettings { name = "EnvLighting" }; AssetDatabase.CreateAsset(ls, path); created = true; }
            ls.bakedGI = (bool?)a["bakedGI"] ?? true; ls.realtimeGI = false;
            ls.directionalityMode = LightmapsMode.CombinedDirectional;
            ls.lightmapper = ((string)a["lightmapper"] ?? "gpu") == "cpu" ? LightingSettings.Lightmapper.ProgressiveCPU : LightingSettings.Lightmapper.ProgressiveGPU;
            ls.lightmapResolution = (float?)a["texelsPerUnit"] ?? 20f;
            ls.lightmapMaxSize = (int?)a["maxSize"] ?? 2048;
            ls.directSampleCount = (int?)a["directSamples"] ?? 32;
            ls.indirectSampleCount = (int?)a["indirectSamples"] ?? 256;
            ls.maxBounces = (int?)a["bounces"] ?? 3;
            ls.ao = (bool?)a["ao"] ?? true; ls.aoMaxDistance = 0.6f;
            ls.mixedBakeMode = MixedLightingMode.IndirectOnly;
            ls.lightmapCompression = LightmapCompression.NormalQuality;
            ls.filteringMode = LightingSettings.FilterMode.Auto;
            EditorUtility.SetDirty(ls); AssetDatabase.SaveAssets();
            Lightmapping.lightingSettings = ls;
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(UnityEngine.SceneManagement.SceneManager.GetActiveScene());
            return new { path, created, directional = ls.directionalityMode.ToString(), lightmapper = ls.lightmapper.ToString(), ls.lightmapResolution, ls.lightmapMaxSize };
        }

        // Adds Warudo's EnvironmentSettings component under the job root and tries its "copy current" method.
        public static object EnvironmentSettings(JObject a)
        {
            var job = Api.LoadJob(a);
            var type = AppDomain.CurrentDomain.GetAssemblies().SelectMany(x => { try { return x.GetTypes(); } catch { return new Type[0]; } })
                .FirstOrDefault(t => t.Name == "EnvironmentSettings" && typeof(MonoBehaviour).IsAssignableFrom(t));
            if (type == null) return new { found = false, note = "EnvironmentSettings type not found - is the Warudo Mod Tool installed?" };
            var g = Api.Group(job, "EnvironmentSettings").gameObject;
            var comp = g.GetComponent(type) ?? g.AddComponent(type);
            var methods = type.GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.DeclaredOnly)
                .Where(m => m.GetParameters().Length == 0).Select(m => m.Name).ToArray();
            string invoked = null;
            var copy = type.GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic)
                .FirstOrDefault(m => m.GetParameters().Length == 0 && m.Name.IndexOf("Copy", StringComparison.OrdinalIgnoreCase) >= 0);
            if (copy != null && ((bool?)a["copy"] ?? true)) { copy.Invoke(comp, null); invoked = copy.Name; EditorUtility.SetDirty(comp); }
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(g.scene);
            return new { found = true, type = type.FullName, invoked, zeroArgMethods = methods };
        }

        // Warudo does not render the scene skybox: build an inverted sky dome with an equirect texture (HDRI/LDR).
        // args: jobDir, texture: "Assets/<mod>/Textures/sky.hdr", exposure, rotation, radius
        public static object SkyDome(JObject a)
        {
            var job = Api.LoadJob(a);
            string tp = (string)a["texture"]; Api.GuardWrite(job, tp);
            var tex = AssetDatabase.LoadAssetAtPath<Texture>(tp) ?? throw new Exception("texture not found " + tp);
            var sh = Shader.Find("EnvHarness/SkyDomeEquirect") ?? throw new Exception("shader EnvHarness/SkyDomeEquirect missing (init_job copies it into <mod>/Shaders)");
            string mp = job.modFolder + "/Materials/SkyDome.mat";
            var mat = AssetDatabase.LoadAssetAtPath<Material>(mp);
            if (mat == null) { mat = new Material(sh); AssetDatabase.CreateAsset(mat, mp); }
            mat.shader = sh; mat.SetTexture("_MainTex", tex); mat.SetFloat("_Exposure", (float?)a["exposure"] ?? 1f); mat.SetFloat("_Rotation", (float?)a["rotation"] ?? 0f);
            EditorUtility.SetDirty(mat);
            var parent = Api.Group(job, "Lighting");
            var dome = parent.Find("SkyDome")?.gameObject;
            if (dome == null)
            {
                dome = GameObject.CreatePrimitive(PrimitiveType.Sphere); dome.name = "SkyDome"; dome.transform.SetParent(parent, false);
                UnityEngine.Object.DestroyImmediate(dome.GetComponent<Collider>());
            }
            float r = (float?)a["radius"] ?? 400f; dome.transform.localScale = Vector3.one * r * 2f;
            var mr = dome.GetComponent<MeshRenderer>(); mr.sharedMaterial = mat; mr.shadowCastingMode = ShadowCastingMode.Off; mr.receiveShadows = false;
            mr.lightProbeUsage = LightProbeUsage.Off; mr.reflectionProbeUsage = ReflectionProbeUsage.Off;
            GameObjectUtility.SetStaticEditorFlags(dome, StaticEditorFlags.BatchingStatic); // NOT ContributeGI
            // also set the scene skybox for editor captures/ambient (harmless in Warudo)
            string skp = job.modFolder + "/Materials/SkyboxPanoramic.mat";
            var sky = AssetDatabase.LoadAssetAtPath<Material>(skp);
            if (sky == null) { sky = new Material(Shader.Find("Skybox/Panoramic")); AssetDatabase.CreateAsset(sky, skp); }
            sky.SetTexture("_MainTex", tex); sky.SetFloat("_Exposure", (float?)a["exposure"] ?? 1f); sky.SetFloat("_Rotation", (float?)a["rotation"] ?? 0f);
            RenderSettings.skybox = sky; DynamicGI.UpdateEnvironment();
            AssetDatabase.SaveAssets();
            UnityEditor.SceneManagement.EditorSceneManager.MarkSceneDirty(dome.scene);
            return new { dome = Audit.Path(dome.transform), material = mp, skybox = skp };
        }
    }
}
