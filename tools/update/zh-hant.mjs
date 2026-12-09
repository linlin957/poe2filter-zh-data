/**
 * zh-hant.mjs — 简体中文 → 繁体中文（国际服 zh-TW 输出）
 *
 * 国际服官方游戏资料本身就是繁体，数据管线原样保留，不做任何转换。
 * 本模块只用于把历史人工词条的简体译文一次性转成繁体，以及校验简体残留。
 * 有 opencc-js 时用 cn→tw（台湾繁体，贴合国际服用词）；未安装时回退内置字表。
 */
import { PAIRS } from './zh-hans.mjs';

const HANS_TO_HANT = new Map();
for (const [hant, hans] of PAIRS) {
  if (!hant || !hans || hant === hans || hant.length !== 1 || hans.length !== 1) continue;
  if (!HANS_TO_HANT.has(hans)) HANS_TO_HANT.set(hans, hant);
}

const converter = await (async () => {
  try {
    const mod = await import('opencc-js');
    const Converter = mod.Converter || mod.default?.Converter;
    if (typeof Converter !== 'function') return null;
    return Converter({ from: 'cn', to: 'tw' });
  } catch {
    return null;
  }
})();

/**
 * 这些字虽然会被 OpenCC「cn→tw」改写，但在繁体里本身也合法（多为专名/异体），
 * 不能当作简体残留，否则「艾里絲」「阿茲里」「灰岩藥劑」会被误判。
 */
const AMBIGUOUS_IN_HANT = new Set([
  '里', '污', '秘', '岩', '兹', '征', '干', '占', '范', '台',
  '夸', '斗', '炽', '游', '棱', '后', '凶', '血', '命', '刃',
  '弓', '弩', '杖', '斧', '予', '它', '其', '所', '些', '等',
  '在', '及', '用', '使', '去', '得', '失', '取', '度', '速',
  '短', '距', '路', '火', '水', '冰', '雷', '暗', '光', '元',
  '素', '抗', '性', '免', '疫', '毒', '狂', '束', '恢', '害',
]);

const SIMPLIFIED_ONLY = new Set(
  [...HANS_TO_HANT.keys()].filter((ch) => !AMBIGUOUS_IN_HANT.has(ch))
);

/** 字符串是否含明确的简体字（用于生成数据的残留检测）。 */
export function hasSimplified(s) {
  if (typeof s !== 'string' || !s) return false;
  return [...s].some((ch) => SIMPLIFIED_ONLY.has(ch));
}

/** 简体 → 繁体。键名（英文原文）不要传进来，只转中文译文。 */
export function toHant(s) {
  if (typeof s !== 'string' || !s) return s;
  if (converter) return converter(s);
  let out = '';
  for (const ch of s) out += HANS_TO_HANT.get(ch) || ch;
  return out;
}

export const converterMode = converter ? 'opencc-js (cn→tw)' : 'built-in char table';
