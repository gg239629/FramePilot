/** CSV 与从表格复制的 TSV 共用解析器。保留引号内的换行、千分位和长文本 ID。 */
export function parseTable(text: string) {
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (input.length > 4_000_000) throw Error("请按月拆分，单次最多 400 万字符");
  const delimiter = input.split("\n", 1)[0]!.includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= input.length; i++) {
    const char = input[i] ?? "\n";
    if (quoted) {
      if (char !== '"') value += char;
      else if (input[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === delimiter || char === "\n") {
      row.push(value.trim());
      if (row.length > 256) throw Error("每行最多 256 列，请仅保留相关列");
      value = "";
      closed = false;
      if (char === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (char === '"' && !value && !closed) quoted = true;
    else if (closed && char.trim()) throw Error(`第 ${rows.length + 1} 行引号格式有误`);
    else value += char;
  }
  if (quoted) throw Error("文件有未闭合的引号");
  return rows;
}

async function parseWorkbook(bytes: Uint8Array) {
  const { unzipSync, strFromU8 } = await import("fflate");
  let size = 0;
  let sheets = 0;
  const files = unzipSync(bytes, { filter(entry) {
    const sheet = /^xl\/worksheets\/sheet\d+\.xml$/.test(entry.name);
    if (sheet) sheets++;
    if (!sheet && entry.name !== "xl/sharedStrings.xml" && entry.name !== "xl/workbook.xml") return false;
    size += entry.originalSize;
    if (size > 18_000_000 || sheets > 1) throw Error("请将目标工作表单独另存，或直接复制需要的行粘贴");
    return true;
  } });
  function xml(path: string) {
    const content = files[path];
    if (!content) throw Error("工作簿缺少数据页，请直接粘贴表格");
    const text = strFromU8(content);
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("不支持该工作簿格式");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror")) throw Error("工作表结构错误");
    return doc;
  }
  const shared = files["xl/sharedStrings.xml"] ? Array.from(xml("xl/sharedStrings.xml").getElementsByTagName("si"),
    item => Array.from(item.getElementsByTagName("t"), node => node.textContent).join("")) : [];
  const sheet = Object.keys(files).find(key => key.startsWith("xl/worksheets/"));
  if (!sheet) throw Error("请使用单工作表 XLSX 文件");
  const workbook = xml("xl/workbook.xml");
  if (["true", "1"].includes(workbook.getElementsByTagName("workbookPr")[0]?.getAttribute("date1904") ?? "")) {
    throw Error("工作簿使用 1904 日期系统，请按文本粘贴日期");
  }
  const table: string[][] = [];
  for (const node of Array.from(xml(sheet).getElementsByTagName("row"))) {
    const row: string[] = [];
    for (const cell of Array.from(node.getElementsByTagName("c"))) {
      const letters = cell.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
      if (!letters) throw Error("工作表列位置缺失");
      const index = Array.from(letters).reduce((n, char) => n * 26 + char.charCodeAt(0) - 64, 0) - 1;
      if (index >= 256) throw Error("最多支持 256 列，请复制有效数据区域");
      const kind = cell.getAttribute("t");
      const raw = cell.getElementsByTagName("v")[0]?.textContent ?? "";
      if (cell.getElementsByTagName("f").length || kind === "e") throw Error("请将公式或错误单元格转为有效值再导入");
      if ((!kind || kind === "n") && /^\d{16,}$/.test(raw)) throw Error("Excel 长编号可能丢失精度，请从平台重新导出文本格式的 ID");
      row[index] = (kind === "s" ? shared[Number(raw)] : kind === "inlineStr" ? cell.textContent : raw)?.trim() ?? "";
    }
    if (row.some(Boolean)) table.push(row);
  }
  const width = table[0]?.length ?? 0;
  return table.map(row => Array.from({ length: Math.max(width, row.length) }, (_, i) => row[i] ?? ""));
}

export async function readTable(file: File) {
  if (file.size > 5_000_000) throw Error("请按月拆分，文件上限 5 MB");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xlsx$/i.test(file.name)) return parseWorkbook(bytes);
  if (!/\.(csv|tsv|txt)$/i.test(file.name)) throw Error("请选择 CSV、TSV 或 XLSX 文件");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder("gb18030", { fatal: true }).decode(bytes); }
  return parseTable(text);
}
