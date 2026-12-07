// Built-in RP unlit equirectangular sky dome (Warudo ignores the scene skybox).
Shader "EnvHarness/SkyDomeEquirect"
{
    Properties
    {
        _MainTex ("Equirect (HDR ok)", 2D) = "grey" {}
        _Tint ("Tint", Color) = (1,1,1,1)
        _Exposure ("Exposure", Range(0, 8)) = 1
        _Rotation ("Rotation", Range(0, 360)) = 0
    }
    SubShader
    {
        Tags { "Queue"="Background+10" "RenderType"="Background" "IgnoreProjector"="True" "PreviewType"="Skybox" }
        Cull Front ZWrite Off Fog { Mode Off }
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex; half4 _MainTex_HDR; half4 _Tint; half _Exposure; float _Rotation;
            struct v2f { float4 pos : SV_POSITION; float3 dir : TEXCOORD0; };
            v2f vert (appdata_base v)
            {
                v2f o; o.pos = UnityObjectToClipPos(v.vertex);
                float3 d = normalize(mul((float3x3)unity_ObjectToWorld, v.vertex.xyz));
                float r = radians(_Rotation); float s, c; sincos(r, s, c);
                o.dir = float3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
                return o;
            }
            half4 frag (v2f i) : SV_Target
            {
                float3 d = normalize(i.dir);
                float2 uv = float2(atan2(d.x, d.z) / (2 * UNITY_PI) + 0.5, asin(clamp(d.y, -1, 1)) / UNITY_PI + 0.5);
                half4 t = tex2Dlod(_MainTex, float4(uv, 0, 0));
                half3 c = DecodeHDR(t, _MainTex_HDR) * _Tint.rgb * _Exposure;
                return half4(c, 1);
            }
            ENDCG
        }
    }
    Fallback Off
}
