import type { ImageContent } from "@earendil-works/pi-ai";
import { CanvasScript } from "@ecomgen/contracts";
import { createAgent, type ReasoningModel } from "./runtime.js";
import { parseJsonResponse } from "./json-response.js";
import { latestAssistantText } from "./model-reply.js";

export async function writeCanvasScript(model: ReasoningModel, apiKey: string, input: {
  prompt: string;
  platform: string;
  ratio: string;
  duration: number;
  product: string;
  description: string | null;
  facts: string[];
  prohibited: string[];
  materials?: Array<{ role: string; description: string }>;
}, images?: ImageContent[]): Promise<CanvasScript> {
  const agent = createAgent({
    workflow: "COPYWRITE", model, apiKey, tools: [],
    systemPrompt: "你是广告导演。只返回 JSON。用中文写可拍摄的短视频剧本。只使用已核实的商品事实，禁止虚构参数或承诺。每个镜头给出静态首帧画面 visual、动作与运镜 motion、口播 dialogue（可为空）和整数秒数 seconds。镜头时长总和必须等于指定时长，单镜头 4 至 15 秒，最多八个镜头。保持人物和商品外观连续。素材按顺序对应附图，actor 是演员，product 是商品，scene 是场景。围绕提供的素材安排剧情，逐镜写出人物、商品和场景的可见特征。若只有文字描述则以文字为准。",
    outputSchema: { name: "canvas_script", schema: CanvasScript },
  });
  await agent.prompt(JSON.stringify(input), images);
  if (agent.state.errorMessage) throw new Error("剧本模型请求失败，请检查模型配置");
  let result: CanvasScript;
  try {
    result = parseJsonResponse(latestAssistantText(agent.state.messages, "Canvas script")) as CanvasScript;
  } catch {
    throw new Error("剧本模型未返回可解析的 JSON，请重试或切换剧本模型");
  }
  if (typeof result?.summary !== "string" || !result.summary.trim() || result.summary.length > 1000) {
    throw new Error("剧本缺少有效的故事概要，请重试或切换剧本模型");
  }
  if (!Array.isArray(result.shots) || result.shots.length < 1 || result.shots.length > 8) {
    throw new Error("剧本须包含 1 至 8 个分镜，请重试或切换剧本模型");
  }
  for (const [index, shot] of result.shots.entries()) {
    const label = "第 " + (index + 1) + " 镜";
    if (!Number.isInteger(shot?.seconds) || shot.seconds < 4 || shot.seconds > 15) {
      throw new Error(label + "时长须为 4 至 15 秒的整数");
    }
    if (typeof shot.visual !== "string" || !shot.visual.trim() || shot.visual.length > 2000) {
      throw new Error(label + "缺少有效的画面描述");
    }
    if (typeof shot.motion !== "string" || !shot.motion.trim() || shot.motion.length > 1000) {
      throw new Error(label + "缺少有效的动作与运镜描述");
    }
    if (shot.dialogue == null) shot.dialogue = "";
    if (typeof shot.dialogue !== "string" || shot.dialogue.length > 500) throw new Error(label + "台词格式不正确");
  }
  const duration = result.shots.reduce((total, shot) => total + shot.seconds, 0);
  if (duration !== input.duration) throw new Error("剧本共 " + duration + " 秒，目标为 " + input.duration + " 秒，请重新生成");
  if (input.prohibited.some((word) => word.trim() && JSON.stringify(result).includes(word.trim()))) {
    throw new Error("剧本包含禁用声明，请修改创意描述");
  }
  return result;
}
