/**
 * sources.mjs — 翻译管线的单一事实来源（等价于参考项目的 relevance.mjs）
 *
 * 要导出哪些表、每张表取哪些字段、走哪条路由，只在本文件定义。
 * gen-config / build-official / build-stats / audit 全部从这里读取，
 * 避免本地配置与 CI 配置漂移（曾出现本地 18 表、CI 16 表不一致）。
 *
 * 为什么是 allow-list 而不是「导出全部有繁中的表」：
 *   游戏数据里有大量官方繁中，但 poe2filter.com 根本不显示——NPC 对话、
 *   任务剧情、微交易、怪物名、登录错误等。全收会把 official.json 从 ~3MB
 *   撑到十几 MB，拖慢扩展初始化（参见 PERFORMANCE-TROUBLESHOOTING.md）。
 *   故只收与站点展示相关的范围：物品 / 技能 / 宝石 / 天赋 / 通货 /
 *   异常状态 / 关键字 / 角色面板 / 升华。
 *
 * 新增一张表 = 只改本文件一次：
 *   1. 判断 route：desc（整句精确，零误判，可大方收）／
 *      ui（短标签精确 + 限长 + denylist）／name（专名，多字词才做子串替换，保守）。
 *   2. columns:'*' 用于纯描述表或纯标签表，未来新增字段自动纳入；
 *      混合表用 columns:[...] 指定列，分流到不同 route。
 *   3. 跑 `node gen-config.mjs --all --refresh-schema` + 导出 + `node audit.mjs`，
 *      看 reports/latest.json 的 gaps / tableGaps，确认没有新出现的疑似相关表。
 *
 * 路由与翻译引擎的匹配策略对应：
 *   desc → 整节点精确（区分大小写），可全收
 *   ui   → 整节点精确（忽略大小写），限长 + denylist
 *   name → 专有名词，多字词才进入短语替换，保守扩张
 *
 * columns: '*' 表示由 schema 动态扫描该表全部 string 列 —— 游戏新增字段会自动纳入。
 */

/** ClientStrings 跨 desc / UI 精选 / 词缀模板三处使用，表名只在这里定义一次。 */
export const CS_TABLE = 'ClientStrings';

export const ROUTED = [
  // ---- 描述 / 说明：整句精确匹配，零误判 ----
  { table: 'CurrencyItems', route: 'desc', columns: '*' },
  { table: 'ActiveSkills', route: 'desc', columns: '*' },
  { table: 'GemEffects', route: 'desc', columns: '*' },
  { table: 'FlavourText', route: 'desc', columns: '*' },
  { table: 'SkillGemInfo', route: 'desc', columns: '*' },
  { table: 'BuffDefinitions', route: 'desc', columns: ['Description'] },
  { table: 'KeywordPopups', route: 'desc', columns: ['Definition'] },
  { table: 'Characters', route: 'desc', columns: ['Description'] },
  { table: 'Ascendancy', route: 'desc', columns: ['FlavourText'] },
  { table: CS_TABLE, route: 'desc', columns: ['Text'] },

  // ---- UI 短标签：整节点精确 + 限长 + denylist ----
  { table: 'ItemClasses', route: 'ui', columns: '*' },
  { table: 'ItemClassCategories', route: 'ui', columns: '*' },
  { table: 'Characters', route: 'ui', columns: ['Name'] },
  { table: 'SupportGemFamily', route: 'ui', columns: '*' },
  { table: 'BuffDefinitions', route: 'ui', columns: ['Name'] },
  { table: 'KeywordPopups', route: 'ui', columns: ['Term'] },
  { table: 'Ascendancy', route: 'ui', columns: ['Name'] },
  { table: 'CharacterPanelStats', route: 'ui', columns: '*' },
  { table: 'GrantedEffectLabels', route: 'ui', columns: ['Text'] },

  // ---- 专有名词：保守 ----
  { table: 'BaseItemTypes', route: 'name', columns: ['Name'] },
  { table: 'PassiveSkills', route: 'name', columns: ['Name'] },
  { table: 'GemTags', route: 'name', columns: ['Name'] },
  { table: 'Quest', route: 'name', columns: ['Name'] },
  { table: 'WorldAreas', route: 'name', columns: ['Name'] },
  { table: 'AlternatePassiveSkills', route: 'name', columns: ['Name'] },
  { table: 'ActiveSkills', route: 'name', columns: ['DisplayedName'] },
];

/** 需要强制导出但由特例脚本处理的表。 */
export const SPECIAL_TABLES = {
  Words: ['Text', 'Text2'],              // 传奇名（多字 Text2）
  UniqueStashLayout: ['WordsKey'],       // 传奇分页 join 键
  [CS_TABLE]: ['Text', 'Id'],            // 按 Id 前缀精选 + 词缀模板来源
};

/** UI 标签长度上限：超过视为句子，交给 desc 路由。 */
export const UI_MAXLEN = 40;

/**
 * 泛用英文字 denylist：poe2filter.com 自身界面也会出现这些词，
 * 用游戏术语替换会造成误伤。比对时一律小写。
 */
export const UI_GENERIC_DENY = new Set([
  'test', 'recently', 'balance', 'cheat', 'treasure!', 'treasure',
  'new', 'and', 'or', 'for', 'may', 'art', 'default', 'none', 'other',
  'options', 'option', 'character', 'level', 'help', 'back', 'next',
  'done', 'cancel', 'ok', 'yes', 'no', 'on', 'off', 'reflection',
  'punishment', 'discipline', 'immunity', 'converted', 'spectral',
  'meta', 'gain', 'gains', 'hidden', 'shown', 'rules', 'filter',
  'preset', 'custom', 'copy', 'save', 'load', 'reset', 'search',
]);

/** ClientStrings 中允许进入 UI 字典的 Id 前缀（其他整表不收，噪音太大）。 */
export const CS_ID_PREFIXES = ['EssenceCategory', 'WeaponClassDisplayName'];

export const entriesFor = (route) =>
  ROUTED.filter((r) => r.route === route).map((r) => ({ table: r.table, columns: r.columns }));

export const allTableNames = () =>
  [...new Set([...ROUTED.map((r) => r.table), ...Object.keys(SPECIAL_TABLES)])];

/** 供 audit 使用：已接入的 Table.Column 集合。 */
export const curatedColumns = () => {
  const set = new Set();
  for (const r of ROUTED) {
    if (r.columns === '*') set.add(`${r.table}.*`);
    else for (const c of r.columns) set.add(`${r.table}.${c}`);
  }
  for (const t of Object.keys(SPECIAL_TABLES)) set.add(`${t}.*`);
  return set;
};
