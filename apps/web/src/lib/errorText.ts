import { isApiError } from "../api/errors";
import { translateErrorMessage } from "./userText";

function validationFields(details: unknown): string {
  if (!Array.isArray(details)) return "";
  const fields = new Set<string>();
  for (const detail of details) {
    if (typeof detail?.path === "string" && detail.path.startsWith("body.")) {
      fields.add(detail.path.slice(5));
    }
  }
  return [...fields].slice(0, 3).join("、");
}

/** 面向用户的错误文案：契约错误附请求 ID 便于排障，非契约错误兜底。 */
export function errorText(error: unknown): string {
  if (isApiError(error)) {
    let message = translateErrorMessage(error.message);
    if (error.code === "VALIDATION_ERROR" && error.message === "Request body does not match the expected schema") {
      const fields = validationFields(error.details);
      message = fields ? `请求参数校验失败，请检查 ${fields}` : "请求参数校验失败，请检查填写内容";
    }
    return error.requestId
      ? `${message}（请求 ID：${error.requestId}）`
      : message;
  }
  return error instanceof Error ? translateErrorMessage(error.message) : "未知错误";
}
