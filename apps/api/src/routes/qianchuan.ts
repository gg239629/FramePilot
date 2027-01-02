import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { QianchuanQuery, sameScope, type ReportLookup } from "@ecomgen/contracts";
import { logLookup, readDelivery, recentLookups } from "@ecomgen/core";
import type { ApiContext } from "../context.js";
import { ApiError } from "../errors.js";
import { ensureProject } from "../helpers.js";
import { parseBody } from "../http-input.js";
import { parameter } from "../input-normalizers.js";

class LookupIssue extends Error {}

function metric(raw: unknown, money = false) {
  if ((typeof raw !== "number" && typeof raw !== "string") ||
      !(money ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(String(raw)) || Number(raw) > 1e12) {
    throw new LookupIssue("平台指标缺失或格式异常，请核对字段和金额单位");
  }
  return Number(raw);
}

/** 一次只读一个计划、一天。禁止自动跟随重定向转发令牌，禁止把平台原始报错写入日志。 */
async function queryDay(project: string, input: QianchuanQuery) {
  const { advertiserId, adId, windowDays } = input.scope;
  const token = process.env.QIANCHUAN_ACCESS_TOKEN;
  if (!token || project !== process.env.QIANCHUAN_PROJECT_ID || advertiserId !== process.env.QIANCHUAN_ADVERTISER_ID ||
      String(windowDays) !== process.env.QIANCHUAN_WINDOW_DAYS) {
    throw new LookupIssue("请检查服务端千川只读授权、项目、广告主及归因窗口配置");
  }
  const params = new URLSearchParams({
    advertiser_id: advertiserId, start_date: input.date, end_date: input.date,
    fields: JSON.stringify(["stat_cost", "show_cnt", "click_cnt", "pay_order_count", "pay_order_amount"]),
    filtering: '{"ad_ids":[' + adId + '],"marketing_goal":"VIDEO_PROM_GOODS"}', page: "1", page_size: "20",
  });
  const res = await fetch("https://api.oceanengine.com/open_api/v1.0/qianchuan/report/ad/get/?" + params, {
    headers: { "Access-Token": token }, redirect: "error", signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new LookupIssue("千川 HTTP " + res.status);
  // 平台 ID 为长整数，Node 22 的 reviver 保留数值原文，避免浮点截断后串计划。
  const data = JSON.parse(await res.text(), (key, value, context?: { source?: string }) =>
    ["ad_id", "advertiser_id"].includes(key) && typeof value === "number" ? context?.source : value);
  if (data.code !== 0) throw new LookupIssue("千川返回错误码 " + (Number.isSafeInteger(data.code) ? data.code : "未知"));
  const list = data.data?.list;
  if (!Array.isArray(list) || list.length !== 1 || data.data.page_info?.total_page > 1 || data.data.page_info?.total_number > 1) {
    throw new LookupIssue("未找到唯一的计划日报，请检查日期、计划 ID 和授权范围");
  }
  const row = list[0];
  if (row.ad_id !== adId || (row.advertiser_id != null && row.advertiser_id !== advertiserId) ||
      (row.stat_datetime != null && String(row.stat_datetime).slice(0, 10) !== input.date)) {
    throw new LookupIssue("平台返回的计划、广告主或日期与请求不一致");
  }
  const metrics = {
    spend: metric(row.stat_cost, true), views: metric(row.show_cnt), clicks: metric(row.click_cnt),
    orders: row.pay_order_count == null ? null : metric(row.pay_order_count),
    sales: row.pay_order_amount == null ? null : metric(row.pay_order_amount, true),
  };
  if (metrics.clicks > metrics.views) throw new LookupIssue("平台点击量超过曝光量，请核对统计口径");
  return metrics;
}

/** 报表预览只写查询记录。采用结果仍须通过带版本号的投放保存接口。 */
export function registerLookups(app: FastifyInstance, { database, repository }: ApiContext) {
  const url = "/api/v1/projects/:projectId/delivery/qianchuan";
  app.get(url, async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    return { items: recentLookups(database, project) };
  });
  app.post(url, async request => {
    const project = parameter(request, "projectId");
    ensureProject(repository, project);
    const input = parseBody(QianchuanQuery, request.body);
    const plan = readDelivery(database, project).plans.find(p => p.id === input.planId);
    if (!plan?.account.startsWith("dy-") || plan.material || !Number.isFinite(Date.parse(input.date)) ||
        new Date(input.date).toISOString().slice(0, 10) !== input.date) {
      throw new ApiError(400, "VALIDATION_ERROR", "请选择本项目的抖音计划和有效日期");
    }
    const result: ReportLookup = { ...input, traceId: randomUUID(), time: new Date().toISOString() };
    try {
      const saved = plan.report?.daily?.[0]?.qianchuan;
      if (saved && !sameScope(saved, input.scope, true)) throw new LookupIssue("已有日报的账户、计划或归因窗口不同");
      result.metrics = await queryDay(project, input);
    } catch (error) {
      result.issue = error instanceof LookupIssue ? error.message : "千川连接超时或响应无法解析，请重试";
    }
    return logLookup(database, project, result);
  });
}
