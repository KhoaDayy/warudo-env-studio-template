// Built-in RP two-sided alpha-cutout foliage/cloth surface shader (Standard lighting, lightmap + probe ready).
Shader "EnvHarness/FoliageTwoSided"
{
    Properties
    {
        _Color ("Color", Color) = (1,1,1,1)
        _MainTex ("Albedo (RGBA)", 2D) = "white" {}
        [Normal] _BumpMap ("Normal", 2D) = "bump" {}
        _Cutoff ("Alpha Cutoff", Range(0,1)) = 0.5
        _Glossiness ("Smoothness", Range(0,1)) = 0.2
        _Translucency ("Back Translucency", Range(0,1)) = 0.35
    }
    SubShader
    {
        Tags { "Queue"="AlphaTest" "RenderType"="TransparentCutout" "IgnoreProjector"="True" }
        Cull Off
        CGPROGRAM
        #pragma surface surf Standard fullforwardshadows alphatest:_Cutoff addshadow
        #pragma target 3.0
        sampler2D _MainTex; sampler2D _BumpMap; fixed4 _Color; half _Glossiness; half _Translucency;
        struct Input { float2 uv_MainTex; fixed facing : VFACE; };
        void surf (Input IN, inout SurfaceOutputStandard o)
        {
            fixed4 c = tex2D(_MainTex, IN.uv_MainTex) * _Color;
            o.Albedo = c.rgb;
            float3 n = UnpackNormal(tex2D(_BumpMap, IN.uv_MainTex));
            o.Normal = IN.facing > 0 ? n : float3(n.xy, -n.z);
            o.Emission = c.rgb * _Translucency * 0.15 * (IN.facing > 0 ? 0 : 1);
            o.Smoothness = _Glossiness; o.Metallic = 0; o.Alpha = c.a;
        }
        ENDCG
    }
    Fallback "Legacy Shaders/Transparent/Cutout/VertexLit"
}
