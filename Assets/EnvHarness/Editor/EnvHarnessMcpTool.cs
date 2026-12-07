using System;
using MCPForUnity.Editor.Helpers;
using MCPForUnity.Editor.Tools;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace EnvHarness
{
    // MCP for Unity custom tool. Call:  env_harness(action="capture", args={...})
    // (or via execute_custom_tool(tool_name="env_harness", parameters={...}); or Code Mode:
    //  execute_code: return EnvHarness.Api.Run("capture", "{...}"); )
    [McpForUnityTool("env_harness", Description = "Warudo environment production harness: init_job, capture (multi-view screenshots + stats; viewSet=lineup, neutralLight), board (image contact sheet; no jobDir needed), audit (Warudo/BiRP/budget checks), snapshot/restore, import_model, pbr_material, lineup, place (batched), remove, set_static, ensure_lighting_settings, environment_settings, sky_dome, ensure_profile, build_mod, restore_profile. args is a JSON object; jobDir is required for all but version.")]
    public static class EnvHarnessMcpTool
    {
        public class Parameters
        {
            [ToolParameter("Action name, e.g. capture, audit, place, snapshot")] public string action { get; set; }
            [ToolParameter("JSON object of action arguments (always include jobDir)", Required = false)] public object args { get; set; }
        }

        public static object HandleCommand(JObject @params)
        {
            if (@params == null) return new ErrorResponse("params required");
            string action = @params["action"]?.ToString();
            JToken t = @params["args"];
            string json = t == null || t.Type == JTokenType.Null ? "{}" : (t.Type == JTokenType.String ? t.ToString() : t.ToString(Formatting.None));
            var res = JObject.Parse(Api.Run(action, json));
            if ((bool?)res["ok"] == true) return new SuccessResponse(action + " ok", res["result"]);
            return new ErrorResponse((string)res["error"] ?? "failed");
        }
    }
}
