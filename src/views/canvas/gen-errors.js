/* 把模型接口吐出来的原始错误翻成人话。
 *
 * 接口常见两类原文：
 *   1. 后端拼的：接口回了 HTTP 400：{"code":20015,"message":"Invalid image_size ...","data":null}
 *   2. 其他调用方直接拿到的 JSON：{"error":{"message":"..."}}
 *
 * explainGenError 只负责提炼「一句话结论 + 怎么处理 + 原始返回」，不改动错误本身；
 * 面板底部显示结论，点开再看处理建议和原始返回，方便排查又不吓人。 */

function scalarText(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

function textOf(value) {
  return typeof value === "string" ? value.trim() : "";
}

function parseJsonBody(raw) {
  if (!raw) return null;
  const starts = [raw.indexOf("{"), raw.indexOf("[")].filter((index) => index >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const candidate = raw.slice(start);
  try {
    return JSON.parse(candidate);
  } catch {
    const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
    if (end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        /* 解析不了就退回字符串匹配 */
      }
    }
    return null;
  }
}

function unescapeJsonString(value) {
  return String(value)
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t");
}

function extractError(raw) {
  const body = parseJsonBody(raw);
  let message = "";
  let code = "";
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const nested = body.error;
    if (nested && typeof nested === "object") {
      message = textOf(nested.message) || textOf(nested.msg) || textOf(nested.detail);
      code = scalarText(nested.code) || textOf(nested.type);
    } else if (typeof nested === "string") {
      message = nested.trim();
    }
    if (!message) message = textOf(body.message) || textOf(body.msg) || textOf(body.detail) || textOf(body.error_msg);
    if (!code) code = scalarText(body.code) || scalarText(body.error_code) || scalarText(body.errorCode);
  }
  if (!message) {
    const hit = raw.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    if (hit) message = unescapeJsonString(hit[1]).trim();
  }
  return { message, code: String(code || "") };
}

function cleanSize(size) {
  return String(size)
    .replace(/\s+/g, "")
    .replace(/[xX*×]/g, " × ");
}

function titleAndHint(raw, message, code, status) {
  const lowerMessage = message.toLowerCase();
  const lowerAll = `${message} ${raw}`.toLowerCase();
  const has = (pattern) => pattern.test(lowerMessage) || pattern.test(lowerAll);

  /* 1. 图片尺寸不被接受：接口会顺带列出支持的档位，优先把可选值整理给用户 */
  if (code === "20015" || /invalid\s+image_size|unsupported\s+image_size|image_size\s+.*(invalid|not\s+support)/i.test(lowerAll)) {
    const sizeHit = message.match(/(?:invalid\s+)?image_size\s*["'“]?(\d+\s*[xX×*]\s*\d+)["'”]?/i) || raw.match(/image_size\s*["'“]?(\d+\s*[xX×*]\s*\d+)["'”]?/i);
    const sizesPartMatch = message.match(/supported[^:：]*[:：]\s*(.+)$/i) || raw.match(/supported[^:：]*[:：]\s*([^"\n]+)/i);
    const sizesPart = sizesPartMatch ? sizesPartMatch[1] : "";
    const supported = [...new Set((sizesPart.match(/\d+\s*[xX×*]\s*\d+/g) || []).map(cleanSize))];
    const current = sizeHit ? cleanSize(sizeHit[1]) : "";
    return {
      title: current ? `图片尺寸 ${current} 不被当前模型支持` : "当前模型不支持这个图片尺寸",
      hint: supported.length
        ? `改用接口支持的尺寸再试：${supported.join("、")}。`
        : "换一个常用尺寸，或到设置里换支持自定义尺寸的模型。",
    };
  }

  /* 2. 鉴权 */
  if (
    status === 401 ||
    status === 403 ||
    has(/invalid\s+api[_\s-]?key|api[_\s-]?key.*(invalid|missing|required)|unauthorized|authentication|invalid\s+token|permission\s+denied|access\s+denied/)
  ) {
    return {
      title: "接口拒绝了当前 API Key",
      hint: "到设置里检查 API Key 是否填写正确、是否已过期，以及有没有这个模型的使用权限。",
    };
  }

  /* 3. 余额 / 额度 / 限流 */
  if (
    status === 402 ||
    has(/insufficient\s+(balance|quota|credit)|quota\s+exceeded|balance\s+is\s+not\s+enough|payment\s+required|billing|余额不足|额度不足|欠费/)
  ) {
    return {
      title: "接口账户余额或额度不足",
      hint: "到模型服务商后台查看余额和用量，充值或调整额度后再试。",
    };
  }
  if (status === 429 || has(/rate\s*limit|too\s+many\s+requests|request\s+limit|请求过于频繁|限流/)) {
    return {
      title: "请求太频繁，被接口限流了",
      hint: "等几十秒再试，或者到设置里降低同时出图的数量。",
    };
  }

  /* 4. 安全审核 */
  if (has(/sensitive|content[_\s-]?policy|safety|moderation|violat|inappropriate|nsfw|审核|违规|敏感/)) {
    return {
      title: "内容被接口的安全审核拦下了",
      hint: "调整提示词，或换一张参考图后再试。",
    };
  }

  /* 5. 模型 / 能力 / 参数 */
  if (has(/model.*(not\s+found|not\s+exist|does\s+not\s+exist|unavailable|not\s+available)|unknown\s+model|invalid\s+model|模型.*(不存在|不可用)/)) {
    return {
      title: "当前模型不可用",
      hint: "到设置里重新读取模型列表，换一个可用模型后再试。",
    };
  }
  if (has(/does\s+not\s+support|not\s+support|unsupported.*(mode|task|operation|image)|不支持.*(图生图|重绘|图片输入)/)) {
    return {
      title: "当前模型不支持这种生成方式",
      hint: "到设置里换一个支持图生图或局部重绘的模型。",
    };
  }
  if (has(/prompt.*(too\s+long|length|exceed|limit)|max.*token|提示词.*(太长|超出)/)) {
    return {
      title: "提示词超出接口长度限制",
      hint: "精简提示词后再试。",
    };
  }
  if (has(/invalid\s+image|image.*(invalid|too\s+large|corrupt|decode|unsupported|format)|unsupported\s+image|invalid\s+base64|参考图.*(无效|太大|读不)/)) {
    return {
      title: "参考图或底图没有被接口接受",
      hint: "换一张清晰的 JPG / PNG 图片，或把图片缩小一些后再试。",
    };
  }

  /* 6. 网络 / 超时 / 服务端故障 */
  if (has(/timeout|timed\s*out|超时/)) {
    return {
      title: "请求接口超时了",
      hint: "检查网络后重试；如果参考图很大，可以先缩小图片再试。",
    };
  }
  if (has(/请求发不出去|连不上|connection\s+(refused|reset|failed|closed)|dns|network|failed\s+to\s+fetch|error\s+sending\s+request/)) {
    return {
      title: "连不上图片接口",
      hint: "检查网络和设置里的接口地址，确认服务能正常访问后再试。",
    };
  }
  if (has(/接口返回的不是\s*json|unexpected\s+token|invalid\s+json|not\s+json/)) {
    return {
      title: "接口返回了无法识别的内容",
      hint: "检查接口地址是否填对，确认它返回的是 JSON 而不是网页。",
    };
  }
  if (status >= 500 || has(/internal\s+server\s+error|bad\s+gateway|service\s+unavailable|gateway\s+timeout|server\s+error/)) {
    return {
      title: "模型服务暂时出错了",
      hint: "稍等一会儿再试；持续失败的话换一个模型或联系模型服务商。",
    };
  }
  if (status === 404 || has(/not\s+found|no\s+route/)) {
    return {
      title: "接口地址或模型地址不存在",
      hint: "到设置里检查接口地址和模型名是否填写正确。",
    };
  }

  /* 7. 兜底：至少告诉用户是接口拒绝了请求，并给可操作的方向 */
  if (status || message || code) {
    return {
      title: status ? `接口没有接受这次生成（HTTP ${status}）` : "接口没有接受这次生成",
      hint: "可以调整提示词、参考图或图片尺寸后再试；点开「详情」能看到接口的原始返回。",
    };
  }
  return {
    title: "生成失败",
    hint: "可以重试一次；如果一直失败，点开「详情」看看具体原因。",
  };
}

export function explainGenError(rawInput) {
  const raw = String(rawInput || "").trim() || "生成失败";
  const statusHit = raw.match(/\bHTTP\s*(\d{3})\b/i);
  const status = statusHit ? Number(statusHit[1]) : 0;
  const { message, code } = extractError(raw);
  const { title, hint } = titleAndHint(raw, message, code, status);
  return {
    title,
    hint,
    detail: message,
    raw,
    code,
    status,
  };
}