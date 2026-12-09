using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;

namespace EnvHarness
{
    // Import of normalized models (FBX + material manifest from normalize_asset.py) and PBR texture sets
    // into the mod folder, building Built-in "Standard" materials with packed MetallicSmoothness.
    public static class Assets
    {
        // args: jobDir, assetId, manifest (path to normalize manifest.json), maxTextureSize, static(bool), category
        public static object ImportModel(JObject a)
        {
            var job = Api.LoadJob(a);
            string id = Safe((string)a["assetId"]);
            string manPath = (string)a["manifest"];
            if (!File.Exists(manPath)) throw new Exception("manifest not found: " + manPath);
            var man = JObject.Parse(File.ReadAllText(manPath));
            string srcDir = Path.GetDirectoryName(manPath);
            int maxTex = (int?)a["maxTextureSize"] ?? 2048;
            bool isStatic = (bool?)a["static"] ?? true;
            string dir = job.modFolder + "/Models/" + id; Api.GuardWrite(job, dir);
            Api.EnsureFolder(dir + "/Textures"); Api.EnsureFolder(dir + "/Materials");

            // "model" (OBJ from scripts/sculta_build.py) or "fbx" (headless Blender normalize_asset.py)
            string modelRel = (string)man["model"] ?? (string)man["fbx"];
            if (string.IsNullOrEmpty(modelRel)) throw new Exception("manifest has neither model nor fbx: " + manPath);
            string fbxSrc = Path.Combine(srcDir, modelRel);
            string ext = Path.GetExtension(modelRel).ToLowerInvariant();
            if (ext != ".fbx" && ext != ".obj") throw new Exception("unsupported model format " + ext + " (fbx or obj)");
            string fbxDst = dir + "/" + id + ext;
            File.Copy(fbxSrc, fbxDst, true);
            if (ext == ".obj")
            {   // keep the .mtl next to the OBJ so usemtl names survive and remap to the Standard materials below
                string mtlSrc = Path.ChangeExtension(fbxSrc, ".mtl");
                if (File.Exists(mtlSrc)) File.Copy(mtlSrc, dir + "/" + Path.GetFileName(mtlSrc), true);
            }
            // textures first, then materials, then the model (importer order lesson: avoid reimport invalidating instances)
            var matDefs = (JArray)man["materials"] ?? new JArray();
            var built = new Dictionary<string, Material>();
            foreach (JObject md in matDefs)
            {
                string mname = (string)md["name"] ?? "mat";
                var tex = new Dictionary<string, string>();
                foreach (var key in new[] { "baseColor", "normal", "roughness", "metallic", "ao", "emission", "opacity" })
                {
                    string f = (string)md[key + "Tex"]; if (string.IsNullOrEmpty(f)) continue;
                    string sp = Path.Combine(srcDir, f); if (!File.Exists(sp)) continue;
                    string dp = dir + "/Textures/" + Path.GetFileName(sp);
                    if (!File.Exists(dp)) File.Copy(sp, dp, true);
                    tex[key] = dp;
                }
                string ms = BuildMetallicSmoothness(tex, dir + "/Textures/" + Safe(mname) + "_MS.png", (float?)md["roughnessFactor"] ?? 0.6f, (float?)md["metallicFactor"] ?? 0f);
                AssetDatabase.Refresh();
                ConfigureTextures(tex, ms, maxTex);
                string alpha = (string)md["alphaMode"] ?? "OPAQUE";
                var col = md["baseColorFactor"] is JArray bc ? new Color((float)bc[0], (float)bc[1], (float)bc[2], bc.Count > 3 ? (float)bc[3] : 1f) : Color.white;
                var mat = MakeStandard(dir + "/Materials/" + Safe(mname) + ".mat", tex, ms, col, alpha, (float?)md["emissionStrength"] ?? 0f, md["emissionColor"] as JArray, (float?)md["roughnessFactor"] ?? 0.65f, (float?)md["metallicFactor"] ?? 0f);
                built[mname] = mat;
            }
            AssetDatabase.ImportAsset(fbxDst, ImportAssetOptions.ForceUpdate);
            var mi = (ModelImporter)AssetImporter.GetAtPath(fbxDst);
            mi.globalScale = 1f; mi.useFileScale = true; mi.importCameras = false; mi.importLights = false; mi.importAnimation = false;
            mi.animationType = ModelImporterAnimationType.None; mi.generateSecondaryUV = isStatic; mi.isReadable = false;
            mi.meshCompression = ModelImporterMeshCompression.Off; mi.importBlendShapes = false; mi.addCollider = (bool?)a["collider"] ?? false;
            mi.materialImportMode = ModelImporterMaterialImportMode.ImportViaMaterialDescription;
            mi.SaveAndReimport();
            // remap embedded material names to our Standard materials
            var embedded = AssetDatabase.LoadAllAssetsAtPath(fbxDst).OfType<Material>().Select(m => m.name).Distinct().ToList();
            var unmapped = new List<string>();
            foreach (var en in embedded)
            {
                Material target = null;
                if (!built.TryGetValue(en, out target)) target = built.FirstOrDefault(kv => en.StartsWith(kv.Key) || kv.Key.StartsWith(en)).Value;
                if (target == null) { target = MakeStandard(dir + "/Materials/" + Safe(en) + ".mat", new Dictionary<string, string>(), null, Color.gray, "OPAQUE", 0, null); unmapped.Add(en); }
                mi.AddRemap(new AssetImporter.SourceAssetIdentifier(typeof(Material), en), target);
            }
            mi.SaveAndReimport();
            var model = AssetDatabase.LoadAssetAtPath<GameObject>(fbxDst);
            var inst = (GameObject)PrefabUtility.InstantiatePrefab(model);
            inst.name = id;
            if (isStatic) foreach (var t in inst.GetComponentsInChildren<Transform>(true)) GameObjectUtility.SetStaticEditorFlags(t.gameObject, StaticEditorFlags.ContributeGI | StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccluderStatic | StaticEditorFlags.OccludeeStatic | StaticEditorFlags.ReflectionProbeStatic);
            string prefabPath = job.modFolder + "/Prefabs/" + id + ".prefab";
            var prefab = PrefabUtility.SaveAsPrefabAsset(inst, prefabPath);
            var b = Api.RootBounds(inst); long tris = inst.GetComponentsInChildren<MeshFilter>().Where(f => f.sharedMesh).Sum(f => (long)f.sharedMesh.triangles.Length / 3);
            UnityEngine.Object.DestroyImmediate(inst);
            return new { assetId = id, prefab = prefabPath, size = new[] { b.size.x, b.size.y, b.size.z }, minY = b.min.y, tris, materials = built.Keys.ToArray(), unmappedMaterials = unmapped };
        }

        // args: jobDir, name, dir (texture set folder, any location), tiling [u,v], maxTextureSize
        public static object PbrMaterial(JObject a)
        {
            var job = Api.LoadJob(a);
            string name = Safe((string)a["name"]); string src = (string)a["dir"];
            int maxTex = (int?)a["maxTextureSize"] ?? 2048;
            if (!Directory.Exists(src)) throw new Exception("texture dir not found: " + src);
            string tdir = job.modFolder + "/Textures/" + name; Api.EnsureFolder(tdir);
            var files = Directory.GetFiles(src).Where(f => new[] { ".png", ".jpg", ".jpeg", ".tga" }.Contains(Path.GetExtension(f).ToLowerInvariant())).ToArray();
            string Find(params string[] keys) => files.FirstOrDefault(f => keys.Any(k => Path.GetFileNameWithoutExtension(f).ToLowerInvariant().Contains(k)));
            var map = new Dictionary<string, string>();
            void Add(string key, string f) { if (f == null) return; string dp = tdir + "/" + Path.GetFileName(f); if (!File.Exists(dp)) File.Copy(f, dp, true); map[key] = dp; }
            Add("baseColor", Find("_diff", "_albedo", "_basecolor", "_col", "_color"));
            Add("normal", Find("_nor_gl", "_normal_gl", "_nrm", "_normal"));
            Add("roughness", Find("_rough"));
            Add("metallic", Find("_metal"));
            Add("ao", Find("_ao", "_occlusion"));
            Add("arm", Find("_arm"));
            if (map.ContainsKey("arm"))
            { // Poly Haven ARM: R=AO G=Roughness B=Metal
                string arm = map["arm"];
                if (!map.ContainsKey("roughness")) map["roughnessFromArm"] = arm;
            }
            string ms = BuildMetallicSmoothness(map, tdir + "/" + name + "_MS.png", 0.6f, 0f);
            AssetDatabase.Refresh(); ConfigureTextures(map, ms, maxTex);
            var mat = MakeStandard(job.modFolder + "/Materials/" + name + ".mat", map, ms, Color.white, "OPAQUE", 0, null);
            var til = a["tiling"] is JArray tl ? new Vector2((float)tl[0], (float)tl[1]) : Vector2.one;
            mat.mainTextureScale = til; mat.SetTextureScale("_BumpMap", til);
            EditorUtility.SetDirty(mat); AssetDatabase.SaveAssets();
            return new { material = AssetDatabase.GetAssetPath(mat), maps = map.Keys.ToArray() };
        }

        // Asset lineup for normalization review: every prefab in a row next to a 1.6 m proxy, neutral light.
        public static object Lineup(JObject a)
        {
            var job = Api.LoadJob(a);
            var root = Api.Group(job, "Lineup");
            foreach (Transform c in root.Cast<Transform>().ToArray()) UnityEngine.Object.DestroyImmediate(c.gameObject);
            var guids = AssetDatabase.FindAssets("t:Prefab", new[] { job.modFolder + "/Prefabs" });
            // rows of at most rowWidth metres so the lineup capture stays legible; architecture-sized prefabs are skipped
            float rowWidth = (float?)a["rowWidth"] ?? 7f, maxDim = (float?)a["maxDim"] ?? 3.5f;
            float x = 0, z = 0, rowDepth = 0, maxX = 0; var placed = new List<object>(); var skipped = new List<string>();
            foreach (var g in guids)
            {
                var p = AssetDatabase.LoadAssetAtPath<GameObject>(AssetDatabase.GUIDToAssetPath(g));
                var inst = (GameObject)PrefabUtility.InstantiatePrefab(p, root);
                var b = Api.RootBounds(inst);
                if (Mathf.Max(b.size.x, b.size.z) > maxDim) { skipped.Add(p.name); UnityEngine.Object.DestroyImmediate(inst); continue; }
                float w = Mathf.Max(0.3f, b.size.x);
                if (x > 0 && x + w > rowWidth) { maxX = Mathf.Max(maxX, x); x = 0; z -= rowDepth + 0.8f; rowDepth = 0; }
                inst.transform.position = new Vector3(x + w * 0.5f - b.center.x + inst.transform.position.x, -b.min.y + inst.transform.position.y, z - b.center.z + inst.transform.position.z);
                placed.Add(new { p.name, height = b.size.y, width = b.size.x, depth = b.size.z });
                x += w + 0.4f; rowDepth = Mathf.Max(rowDepth, b.size.z);
            }
            maxX = Mathf.Max(maxX, x);
            root.position = new Vector3(-maxX * 0.5f, 0, 30f); // far from the set
            return new { count = placed.Count, width = maxX, rows = Mathf.RoundToInt(-z / 1f), center = new[] { 0f, 0f, 30f }, items = placed, skippedLarge = skipped, note = "capture with viewSet lineup; large (architecture) prefabs are reviewed in the blockout/assembly captures; remove with remove {paths:['Lineup']} when done" };
        }

        // ---- helpers ----
        static string BuildMetallicSmoothness(Dictionary<string, string> tex, string outPath, float roughFactor, float metalFactor)
        {
            string rough = tex.ContainsKey("roughness") ? tex["roughness"] : null;
            string arm = tex.ContainsKey("roughnessFromArm") ? tex["roughnessFromArm"] : (tex.ContainsKey("arm") ? tex["arm"] : null);
            string metal = tex.ContainsKey("metallic") ? tex["metallic"] : null;
            if (rough == null && arm == null && metal == null) return null;
            Texture2D R = Load(rough), A = Load(arm), M = Load(metal);
            int w = new[] { R, A, M }.Where(t => t != null).Max(t => t.width), h = new[] { R, A, M }.Where(t => t != null).Max(t => t.height);
            Color[] rp = R != null ? Fit(R, w, h) : null, ap = A != null ? Fit(A, w, h) : null, mp = M != null ? Fit(M, w, h) : null;
            var o = new Color[w * h];
            for (int i = 0; i < o.Length; i++)
            {
                float rough01 = rp != null ? rp[i].r : (ap != null ? ap[i].g : roughFactor);
                float metal01 = mp != null ? mp[i].r : (ap != null && rp == null ? ap[i].b : metalFactor);
                o[i] = new Color(metal01, metal01, metal01, 1f - rough01);
            }
            var outT = new Texture2D(w, h, TextureFormat.RGBA32, false, true); outT.SetPixels(o); outT.Apply();
            File.WriteAllBytes(outPath, outT.EncodeToPNG());
            foreach (var t in new[] { R, A, M, outT }) if (t) UnityEngine.Object.DestroyImmediate(t);
            return outPath;
        }

        static Texture2D Load(string assetOrFile)
        {
            if (assetOrFile == null) return null;
            var t = new Texture2D(2, 2, TextureFormat.RGBA32, false, true); // linear read of data maps
            t.LoadImage(File.ReadAllBytes(assetOrFile)); return t;
        }

        static Color[] Fit(Texture2D t, int w, int h) { if (t.width == w && t.height == h) return t.GetPixels(); var s = Capture.Scale(t, w, h); var p = s.GetPixels(); UnityEngine.Object.DestroyImmediate(s); return p; }

        static void ConfigureTextures(Dictionary<string, string> tex, string ms, int maxTex)
        {
            foreach (var kv in tex)
            {
                var ti = AssetImporter.GetAtPath(kv.Value) as TextureImporter; if (ti == null) continue;
                bool data = kv.Key != "baseColor" && kv.Key != "emission";
                if (kv.Key == "normal") ti.textureType = TextureImporterType.NormalMap; else ti.textureType = TextureImporterType.Default;
                ti.sRGBTexture = !data; ti.maxTextureSize = Math.Min(maxTex, 4096); ti.mipmapEnabled = true;
                ti.textureCompression = TextureImporterCompression.Compressed; ti.crunchedCompression = false; ti.anisoLevel = 4;
                ti.SaveAndReimport();
            }
            if (ms != null) { var ti = AssetImporter.GetAtPath(ms) as TextureImporter; if (ti != null) { ti.sRGBTexture = false; ti.alphaSource = TextureImporterAlphaSource.FromInput; ti.maxTextureSize = Math.Min(maxTex, 4096); ti.SaveAndReimport(); } }
        }

        static Material MakeStandard(string path, Dictionary<string, string> tex, string ms, Color col, string alphaMode, float emission, JArray emissionColor, float roughFactor = 0.65f, float metalFactor = 0f)
        {
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null) { mat = new Material(Shader.Find("Standard")); AssetDatabase.CreateAsset(mat, path); }
            mat.shader = Shader.Find("Standard");
            mat.color = col;
            T(mat, "_MainTex", tex, "baseColor");
            if (T(mat, "_BumpMap", tex, "normal")) { mat.EnableKeyword("_NORMALMAP"); mat.SetFloat("_BumpScale", 1f); }
            if (T(mat, "_OcclusionMap", tex, "ao")) mat.SetFloat("_OcclusionStrength", 1f);
            if (ms != null) { mat.SetTexture("_MetallicGlossMap", AssetDatabase.LoadAssetAtPath<Texture2D>(ms)); mat.EnableKeyword("_METALLICGLOSSMAP"); mat.SetFloat("_GlossMapScale", 1f); mat.SetFloat("_SmoothnessTextureChannel", 0); }
            else { mat.SetFloat("_Glossiness", Mathf.Clamp01(1f - roughFactor)); mat.SetFloat("_Metallic", Mathf.Clamp01(metalFactor)); }
            if (tex.ContainsKey("emission") || emission > 0)
            {
                T(mat, "_EmissionMap", tex, "emission");
                var ec = emissionColor != null ? new Color((float)emissionColor[0], (float)emissionColor[1], (float)emissionColor[2]) : Color.white;
                mat.SetColor("_EmissionColor", ec * Mathf.Max(1f, emission)); mat.EnableKeyword("_EMISSION");
                mat.globalIlluminationFlags = MaterialGlobalIlluminationFlags.BakedEmissive;
            }
            switch ((alphaMode ?? "OPAQUE").ToUpperInvariant())
            {
                case "MASK": SetMode(mat, 1); break;
                case "BLEND": SetMode(mat, 3); break;
                default: SetMode(mat, 0); break;
            }
            EditorUtility.SetDirty(mat); return mat;
        }

        static bool T(Material m, string prop, Dictionary<string, string> tex, string key)
        {
            if (!tex.ContainsKey(key)) return false; var t = AssetDatabase.LoadAssetAtPath<Texture2D>(tex[key]); if (t == null) return false; m.SetTexture(prop, t); return true;
        }

        // Standard shader blend modes: 0 Opaque, 1 Cutout, 2 Fade, 3 Transparent
        static void SetMode(Material m, int mode)
        {
            m.SetFloat("_Mode", mode);
            switch (mode)
            {
                case 0: m.SetOverrideTag("RenderType", ""); m.SetInt("_SrcBlend", 1); m.SetInt("_DstBlend", 0); m.SetInt("_ZWrite", 1); m.DisableKeyword("_ALPHATEST_ON"); m.DisableKeyword("_ALPHABLEND_ON"); m.DisableKeyword("_ALPHAPREMULTIPLY_ON"); m.renderQueue = -1; break;
                case 1: m.SetOverrideTag("RenderType", "TransparentCutout"); m.SetInt("_SrcBlend", 1); m.SetInt("_DstBlend", 0); m.SetInt("_ZWrite", 1); m.EnableKeyword("_ALPHATEST_ON"); m.DisableKeyword("_ALPHABLEND_ON"); m.DisableKeyword("_ALPHAPREMULTIPLY_ON"); m.renderQueue = 2450; m.SetFloat("_Cutoff", 0.5f); break;
                default: m.SetOverrideTag("RenderType", "Transparent"); m.SetInt("_SrcBlend", 1); m.SetInt("_DstBlend", 10); m.SetInt("_ZWrite", 0); m.DisableKeyword("_ALPHATEST_ON"); m.DisableKeyword("_ALPHABLEND_ON"); m.EnableKeyword("_ALPHAPREMULTIPLY_ON"); m.renderQueue = 3000; break;
            }
        }

        internal static string Safe(string s) { if (string.IsNullOrEmpty(s)) throw new Exception("name required"); return new string(s.Select(c => char.IsLetterOrDigit(c) || c == '-' || c == '_' ? c : '_').ToArray()); }
    }
}
