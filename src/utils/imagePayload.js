/**
 * image-payload — 图片上传载荷适配工具（纯逻辑，零依赖，隔离产出，未接生产）。
 *
 * 背景：教材切图前端用 FormData、后端要 JSON base64，两边不一致。
 * 本模块把两种载荷统一校验并互转：parseBase64Payload 校验并归一化
 * base64 载荷，toJsonBody 产出后端 JSON 体，sniffMime 按魔数识别格式。
 *
 * 边界：只校验 base64 合法性、mime 白名单、解码字节数与魔数一致性；
 * 不校验图片完整结构（不解码像素、不查 CRC/尺寸），不做网络/文件读写。
 * filename 原样透传，后端落盘时须自行防路径穿越。
 */

                          
                                                                     
                                                                                      

                                   
                    
              
               
               
               
                    

/** 带 code 的校验错误，调用方按 code 分支处理，不靠 message 文案。 */
export class ImagePayloadError extends Error {
           code                       ;
  constructor(code                       , message        ) {
    super(message);
    this.name = "ImagePayloadError";
    this.code = code;
  }
}

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_ALLOWED_MIMES                    = [
  "image/png",
  "image/jpeg",
  "image/webp",
];

function fail(code                       , message        )        {
  throw new ImagePayloadError(code, message);
}

/** mime 归一化：小写、去空白、image/jpg 别名归 image/jpeg。 */
function normalizeMime(mime        )         {
  const m = mime.trim().toLowerCase();
  return m === "image/jpg" ? "image/jpeg" : m;
}

/**
 * 按魔数识别图片格式：png / jpeg / webp / gif，识别不了返回 null。
 * 只看文件头字节，不保证图片完整可解码。
 */
export function sniffMime(bytes            )                {
  if (!(bytes instanceof Uint8Array)) return null;
  const startsWith = (sig                   , offset = 0)          =>
    bytes.length >= offset + sig.length &&
    sig.every((b, i) => bytes[offset + i] === b);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith([0xff, 0xd8, 0xff])) return "image/jpeg";
  // GIF87a / GIF89a
  if (
    startsWith([0x47, 0x49, 0x46, 0x38]) &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  // RIFF....WEBP
  if (
    startsWith([0x52, 0x49, 0x46, 0x46]) &&
    startsWith([0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * 拆 data URI：返回 { mime, base64 }；不是 data URI 返回 null。
 * 非 base64 的 data URI（如 data:image/png,abc）抛 INVALID_BASE64。
 */
function splitDataUri(
  text        ,
)                                                 {
  if (!/^data:/i.test(text)) return null;
  const comma = text.indexOf(",");
  if (comma < 0) fail("INVALID_BASE64", "data URI 缺少逗号分隔");
  const header = text.slice(5, comma);
  const parts = header.split(";");
  const mime = parts[0]?.trim() ? normalizeMime(parts[0]) : null;
  const isBase64 = parts
    .slice(1)
    .some((p) => p.trim().toLowerCase() === "base64");
  if (!isBase64) fail("INVALID_BASE64", "data URI 不是 base64 编码");
  return { mime, base64: text.slice(comma + 1) };
}

/**
 * 严格校验并解码 base64：容忍空白/换行包裹，拒绝非法字符、坏填充、
 * 非规范尾位（如 Zh==）。返回归一化裸 base64（带规范填充）与字节。
 * 解码前先按长度估算字节数，明显超限直接 TOO_LARGE，避免大分配。
 */
function decodeBase64(
  raw        ,
  maxBytes        ,
)                                        {
  const compact = raw.replace(/\s+/g, "");
  if (!compact) fail("INVALID_BASE64", "base64 内容为空");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    fail("INVALID_BASE64", "base64 含非法字符或填充位置错误");
  }
  const padMatch = compact.match(/=+$/);
  const pad = padMatch ? padMatch[0].length : 0;
  if (pad > 0 && compact.length % 4 !== 0) {
    fail("INVALID_BASE64", "base64 填充长度不合法");
  }
  if (compact.length % 4 === 1) {
    fail("INVALID_BASE64", "base64 长度不合法");
  }
  const estimated = Math.floor((compact.length * 3) / 4);
  if (estimated - 2 > maxBytes) {
    fail("TOO_LARGE", `图片超过大小上限 ${maxBytes} 字节`);
  }
  const padded = compact + "=".repeat((4 - (compact.length % 4)) % 4);
  let binary        ;
  try {
    binary = atob(padded);
  } catch {
    fail("INVALID_BASE64", "base64 解码失败");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // 规范性复核：重编码须与输入一致，挡非规范尾位。
  let reencoded = "";
  const CHUNK = 32766; // 须为 3 的倍数，否则分块 btoa 会在中间产生填充
  for (let i = 0; i < bytes.length; i += CHUNK) {
    reencoded += btoa(
      String.fromCharCode(...bytes.subarray(i, i + CHUNK)),
    );
  }
  if (reencoded !== padded) {
    fail("INVALID_BASE64", "base64 非规范编码");
  }
  if (bytes.length > maxBytes) {
    fail("TOO_LARGE", `图片超过大小上限 ${maxBytes} 字节`);
  }
  return { base64: padded, bytes };
}

                                     
                    
                          
 

/**
 * 校验并归一化 base64 图片载荷，返回 { kind:'base64', data:裸base64, mime, filename? }。
 *
 * input 可为：data URI 字符串、裸 base64 字符串（mime 由魔数识别）、
 * 或对象 { data, mime?, filename?, kind?:'base64' }（data 可为 data URI 或裸 base64）。
 *
 * 校验顺序：形状(BAD_SHAPE) → 声明 mime 白名单(BAD_MIME) →
 * base64 合法性(INVALID_BASE64) → 解码字节数(TOO_LARGE) →
 * 魔数与声明 mime 一致性(MIME_MISMATCH；无声明时以魔数为准，
 * 魔数识别不了抛 BAD_MIME)。默认上限 5MB、白名单 png/jpeg/webp。
 */
export function parseBase64Payload(
  input         ,
  opts                     ,
)                                            {
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    fail("BAD_SHAPE", "maxBytes 必须是正数");
  }
  const allowed = new Set(
    (opts?.allowedMimes ?? DEFAULT_ALLOWED_MIMES).map((m) =>
      typeof m === "string" ? normalizeMime(m) : "",
    ),
  );

  let rawData        ;
  let declaredMime                = null;
  let filename                    ;

  if (typeof input === "string") {
    if (!input.trim()) fail("BAD_SHAPE", "input 字符串为空");
    rawData = input.trim();
  } else if (input !== null && typeof input === "object" && !Array.isArray(input)) {
    const obj = input                           ;
    if (obj.kind !== undefined && obj.kind !== "base64") {
      fail("BAD_SHAPE", "parseBase64Payload 只接受 base64 载荷");
    }
    if (typeof obj.data !== "string" || !obj.data.trim()) {
      fail("BAD_SHAPE", "data 必须是非空字符串");
    }
    rawData = obj.data.trim();
    if (obj.mime !== undefined && obj.mime !== null) {
      if (typeof obj.mime !== "string" || !obj.mime.trim()) {
        fail("BAD_SHAPE", "mime 必须是非空字符串");
      }
      declaredMime = normalizeMime(obj.mime);
    }
    if (obj.filename !== undefined && obj.filename !== null) {
      if (typeof obj.filename !== "string") {
        fail("BAD_SHAPE", "filename 必须是字符串");
      }
      filename = obj.filename.trim() || undefined;
    }
  } else {
    fail("BAD_SHAPE", "input 必须是字符串或对象");
  }

  const uri = splitDataUri(rawData);
  const base64Raw = uri ? uri.base64 : rawData;
  if (uri?.mime) {
    if (declaredMime && declaredMime !== uri.mime) {
      fail(
        "MIME_MISMATCH",
        `声明 mime ${declaredMime} 与 data URI mime ${uri.mime} 不一致`,
      );
    }
    declaredMime = uri.mime;
  }

  if (declaredMime !== null && !allowed.has(declaredMime)) {
    fail("BAD_MIME", `mime 不在白名单内: ${declaredMime}`);
  }

  const { base64, bytes } = decodeBase64(base64Raw, maxBytes);
  const sniffed = sniffMime(bytes);

  if (declaredMime === null) {
    if (sniffed === null) fail("BAD_MIME", "无法由魔数识别图片格式");
    if (!allowed.has(sniffed)) {
      fail("BAD_MIME", `mime 不在白名单内: ${sniffed}`);
    }
    declaredMime = sniffed;
  } else if (sniffed !== declaredMime) {
    fail(
      "MIME_MISMATCH",
      `声明 mime ${declaredMime} 与实际魔数 ${sniffed ?? "未知"} 不一致`,
    );
  }

  return filename
    ? { kind: "base64", data: base64, mime: declaredMime, filename }
    : { kind: "base64", data: base64, mime: declaredMime };
}

                                
                       
               
                   
 

const EXT_BY_MIME                         = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * 产出后端 JSON 体 { image_base64, mime, filename }。
 * base64 载荷直接转换（data 可为 data URI，自动剥头；只做形状与
 * base64 合法性校验，不重复大小/白名单/魔数校验——那是
 * parseBase64Payload 的职责，避免自定义 opts 解析后在此被默认口径误杀）。
 * formdata 载荷本身不含字节，须另传 base64Data（裸 base64 或 data URI），
 * 缺失抛 NEED_DATA；解码字节数与 p.size 不一致抛 BAD_SHAPE。
 * filename 缺省按 mime 生成 image.<ext>。
 */
export function toJsonBody(p              , base64Data         )                {
  if (p === null || typeof p !== "object") {
    fail("BAD_SHAPE", "载荷必须是对象");
  }
  if (p.kind === "base64") {
    if (typeof p.data !== "string" || !p.data.trim()) {
      fail("BAD_SHAPE", "data 必须是非空字符串");
    }
    if (typeof p.mime !== "string" || !p.mime.trim()) {
      fail("BAD_SHAPE", "mime 必须是非空字符串");
    }
    const mime = normalizeMime(p.mime);
    const uri = splitDataUri(p.data.trim());
    const { base64 } = decodeBase64(
      uri ? uri.base64 : p.data.trim(),
      Number.POSITIVE_INFINITY,
    );
    const filename =
      typeof p.filename === "string" && p.filename.trim()
        ? p.filename.trim()
        : `image.${EXT_BY_MIME[mime] ?? "bin"}`;
    return { image_base64: base64, mime, filename };
  }
  if (p.kind === "formdata") {
    if (typeof p.field !== "string" || !p.field.trim()) {
      fail("BAD_SHAPE", "field 必须是非空字符串");
    }
    if (typeof p.filename !== "string" || !p.filename.trim()) {
      fail("BAD_SHAPE", "filename 必须是非空字符串");
    }
    if (typeof p.mime !== "string" || !p.mime.trim()) {
      fail("BAD_SHAPE", "mime 必须是非空字符串");
    }
    if (!Number.isInteger(p.size) || p.size < 0) {
      fail("BAD_SHAPE", "size 必须是非负整数");
    }
    if (typeof base64Data !== "string" || !base64Data.trim()) {
      fail("NEED_DATA", "formdata 载荷缺 base64Data，无法产出 JSON 体");
    }
    const uri = splitDataUri(base64Data.trim());
    const { base64, bytes } = decodeBase64(
      uri ? uri.base64 : base64Data.trim(),
      Number.POSITIVE_INFINITY,
    );
    if (bytes.length !== p.size) {
      fail(
        "BAD_SHAPE",
        `base64Data 解码字节数 ${bytes.length} 与 size ${p.size} 不一致`,
      );
    }
    return {
      image_base64: base64,
      mime: normalizeMime(p.mime),
      filename: p.filename.trim(),
    };
  }
  fail("BAD_SHAPE", "未知载荷 kind");
}
