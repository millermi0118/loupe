// Interface languages. English text is the key: t('Drop the shoot') returns the translation
// for the current language, or the English when there isn't one. Placeholders like {n} are
// filled from vars. To add a language, add it to LANGS and give it a dictionary below.

export const LANGS = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '简体中文' },
];

const KEY = 'loupe.lang';
let lang = (() => {
  try { const s = localStorage.getItem(KEY); if (LANGS.some((l) => l.id === s)) return s; } catch (e) { /* storage blocked */ }
  return /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en';
})();
document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';

export const getLang = () => lang;
export function setLang(l) {
  if (!LANGS.some((x) => x.id === l)) return;
  lang = l;
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
  try { localStorage.setItem(KEY, l); } catch (e) { /* storage blocked: lasts for this visit */ }
}

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m)) : s);

export function t(en, vars) {
  if (en == null) return '';
  const d = DICT[lang];
  return fill((d && d[en]) || en, vars);
}

// Plurals: English picks one/other; languages without plural forms use the 'other' entry.
export function tp(n, one, other, vars = {}) {
  const v = { ...vars, n };
  if (lang === 'en') return fill(n === 1 ? one : other, v);
  const d = DICT[lang] || {};
  return fill(d[other] || d[one] || other, v);
}

const ZH = {
  // chrome, steps
  'How it works': '使用说明', 'cull · edit · cover': '选片 · 修图 · 封面',
  'Your look': '我的风格', 'New shoot': '新拍摄', 'Pick': '选片', 'Edit': '修图', 'Cover': '封面',
  'no timestamp': '无时间', 'Where your tones sit, from shadows to highlights': '从暗部到高光的影调分布',

  // step 1
  'Step 1 · Style profile': '第 1 步 · 风格档案',
  'Teach Loupe <em>your look</em>': '让 Loupe 学会<em>你的风格</em>',
  "Drop photos you've already edited and posted. Loupe learns your tones, color, contrast and framing, and uses them to pick and edit every new shoot. More photos make a sharper profile.": '上传你已经修好并发布过的照片。Loupe 会学习你的影调、色彩、对比度和构图，用来挑选和修饰每一次新拍摄。照片越多，档案越准确。',
  'Next: new shoot →': '下一步：新拍摄 →',
  'Add more past edits': '添加更多过往作品', 'Drop your past edits': '拖入你的过往作品',
  'JPEG, PNG, WebP, HEIC or PDF · 20+ photos recommended · upload once, Loupe keeps your profile': '支持 JPEG、PNG、WebP、HEIC 或 PDF · 建议 20 张以上 · 只需上传一次，Loupe 会保存你的档案',
  '{n} reference photos': '{n} 张参考照片', SAMPLE: '示例',
  "Delete all {n} photos from your profile? This can't be undone.": '从档案中删除全部 {n} 张照片？此操作无法撤销。',
  Delete: '删除', Keep: '保留', 'Delete profile': '删除档案', 'Remove {name} from your profile': '从档案中移除 {name}',
  'Use a sample profile': '使用示例档案', 'Your profile': '我的档案', 'Profile strength': '档案完整度',
  '{n} photos · {pct}% confident': '{n} 张照片 · 可信度 {pct}%',
  Empty: '空', Sketch: '初步', Forming: '成形中', Solid: '稳定', 'Locked in': '已定型',
  'Face look · used by Match my look': '面部风格 · 用于「匹配我的风格」',
  'Heavily smoothed skin': '磨皮较重', 'Smoothed skin': '轻度磨皮', 'Natural skin texture': '保留自然肤质',
  'warm tone': '暖调', 'cool tone': '冷调', 'neutral tone': '中性色调',
  'learned from {n} photos with a face': '从 {n} 张有人脸的照片中学习',
  'No faces found in your past edits yet. Match my look needs a few photos where your face is clearly visible.': '过往作品中还没有识别到人脸。「匹配我的风格」需要几张能清楚看到脸的照片。',
  'Overall style · used for picking': '整体风格 · 用于选片', 'Tone curve': '影调曲线',
  'Pink is where your tones sit, dashed is a straight scan. Raised left end = lifted blacks.': '粉色是你的影调，虚线是未调整的原始状态。左端抬高 = 黑位提亮。',
  Brightness: '亮度', Contrast: '对比度', Warmth: '色温', Saturation: '饱和度',
  'Add photos to see your palette, tone curve and color stats.': '添加照片后可查看你的色板、影调曲线和色彩数据。',
  'Taste model': '审美模型', '{n} comparisons': '{n} 次比较',
  'What Loupe weighs when picking. It retrains every time you play This or That on the Pick step.': 'Loupe 选片时看重的因素。每次在选片步骤玩「二选一」都会重新学习。',
  'Reset taste': '重置审美',
  'Your profile already holds {max} photos. Remove some to add new ones.': '档案已有 {max} 张照片。请先移除一些再添加。',
  'Only the first {room} photos fit (a profile holds {max}).': '只能再加入前 {room} 张（档案上限 {max} 张）。',
  'Saved {n} photos to your profile.': '已将 {n} 张照片保存到档案。',
  "It'll be here next time, on any device.": '下次在任何设备上都能用。',
  "It'll be here next time you open Loupe in this browser.": '下次在这个浏览器打开 Loupe 时还在。',
  'Loading your saved profile…': '正在加载已保存的档案…',
  "This is a sample profile and isn't saved. Drop your own past edits to replace it. You only need to do this once.": '这是示例档案，不会保存。拖入你自己的过往作品来替换它，只需做一次。',
  'This browser blocks storage, so the profile lasts until you close the page.': '此浏览器禁止存储，档案在关闭页面后会消失。',
  '✓ Saved to your account. It loads automatically next time, on any device. Only small thumbnails and measurements are kept, never the original files.': '✓ 已保存到你的账号，下次在任何设备上都会自动加载。只保存小缩略图和测量数据，从不保存原图。',
  '✓ Saved in this browser. It loads automatically next time. Only small thumbnails and measurements are kept, never the original files.': '✓ 已保存在此浏览器，下次会自动加载。只保存小缩略图和测量数据，从不保存原图。',
  // profile chips (engine.describeProfile)
  Warm: '暖调', Cool: '冷调', Neutral: '中性', 'Punchy contrast': '高对比', 'Soft contrast': '柔和对比', 'Medium contrast': '中等对比',
  Saturated: '高饱和', 'Muted color': '低饱和', 'Natural color': '自然色彩', 'Lifted blacks': '黑位提亮', 'Deep blacks': '深黑',
  'High key': '高调', 'Low key': '低调', 'Mid key': '中间调', 'Shoots vertical': '多为竖拍', 'Shoots horizontal': '多为横拍', 'Mixed framing': '横竖混合',
  // taste features (engine.FEATURES)
  'Your taste': '你的审美', Sharpness: '清晰度', Exposure: '曝光', 'Face & expression': '面部与表情', Composition: '构图',
  'Subject pop': '主体突出', Color: '色彩', 'Matches your look': '符合你的风格', 'Matches the brief': '符合需求',
  // pick reasons (engine.reasonsFor)
  'Like what you post': '像你会发的', 'Close to your past edits': '接近你的过往作品', 'Eyes open, good expression': '睁眼，表情好',
  'Strong expression': '表情出彩', 'Tack sharp': '非常清晰', 'Strong framing': '构图出色', 'Clean exposure': '曝光干净',
  'Fits the brief': '符合需求', 'Subject stands out': '主体突出', 'Rich color': '色彩丰富',

  // step 2
  'Step 2 · Brief + upload': '第 2 步 · 需求 + 上传', '✓ Your profile · {n} photos': '✓ 我的档案 · {n} 张', saved: '已保存',
  'Edit profile': '编辑档案', 'Drop the <em>whole shoot</em>': '拖入<em>整组照片</em>',
  'Tell Loupe how many photos you want and the vibe. It groups the shoot into scenes by capture time and location, collapses bursts, and ranks every frame.': '告诉 Loupe 你要几张、什么感觉。它会按拍摄时间和地点分场景、合并连拍，并给每一张排序。',
  'Cull {n} frames →': '开始选片（{n} 张）→', 'Cull frames →': '开始选片 →', 'The brief': '选片需求',
  'e.g. 8 pics, warm film vibe, no closed eyes': '例如：选8张，暖色胶片感，不要闭眼',
  'More descriptions': '更多描述词', Count: '数量', Look: '风格', Moments: '瞬间', Shots: '景别', For: '用途',
  'Drop the shoot': '拖入这次拍摄的照片',
  'Straight off the camera or phone: JPEG, HEIC, PNG, WebP, or a PDF of proofs (one frame per page). Original files keep the capture times Loupe uses to find scenes.': '直接从相机或手机导入：JPEG、HEIC、PNG、WebP，或小样 PDF（每页一张）。原始文件保留拍摄时间，Loupe 用它来划分场景。',
  '{n} frames loaded': '已载入 {n} 张', Clear: '清空', 'Load the 16-frame sample shoot': '载入 16 张示例照片',
  'Let Claude choose the picks': '让 Claude 来选片',
  'Loupe checks the shoot on your device first, then sends small previews (480px JPEGs, no originals, no location) of up to {max} frames and 3 of your past edits to the Loupe server, which asks Claude to look at every frame and choose. Each run uses Anthropic API credits.': 'Loupe 先在你的设备上检查照片，然后把最多 {max} 张小预览图（480px JPEG，不含原图和位置）和 3 张过往作品发送到 Loupe 服务器，由 Claude 逐张查看后挑选。每次运行都会消耗 Anthropic API 额度。',
  'Let Claude judge faces and your taste': '让 Claude 判断表情和审美',
  "Claude sees small thumbnails of the shoot next to 3 of your past edits and rates each frame on how likely you'd post it, plus eyes, expression and angle. It asks permission the first time.": 'Claude 会对照你的 3 张过往作品查看缩略图，为每张评估你发布的可能性，以及眼睛、表情和角度。首次使用时会请求授权。',
  "Claude isn't connected on this page": '此页面未连接 Claude',
  'so picks use on-device scoring: similarity to your past posts plus sharpness, exposure, faces and framing.': '，所以使用设备端评分：与过往作品的相似度，加上清晰度、曝光、人脸和构图。',
  'What happens next': '接下来会发生什么', 'Cluster by capture time and GPS into scenes': '按拍摄时间和 GPS 分成场景',
  'Merge near-duplicates into bursts and sort shots: close-up, half body, full body, side profile, group, scene': '合并相似的连拍，并按景别分类：特写、半身、全身、侧脸、合照、场景',
  'Check sharpness, exposure, eyes and faces on your device': '在你的设备上检查清晰度、曝光、眼睛和人脸',
  'Claude looks at every frame and chooses, following your brief': 'Claude 按你的需求逐张查看并挑选',
  "Score your taste, faces, sharpness, exposure, framing and color, weighted by what you've taught Loupe": '按你教给 Loupe 的偏好，为审美、人脸、清晰度、曝光、构图和色彩打分',
  '{n} picks': '{n} 张', '6 picks (default)': '6 张（默认）',
  'Add a vibe like warm, moody, film, bright, vivid or b&w, or a shot like close-ups or full body.': '加上风格，如暖调、暗调、胶片、明亮、鲜艳或黑白，或景别，如特写、全身。',
  moody: '暗调', bright: '明亮', warm: '暖调', cool: '冷调', film: '胶片', vivid: '鲜艳', muted: '低饱和', 'b&w': '黑白', candid: '自然抓拍', 'no closed eyes': '不要闭眼',
  'Close-up': '特写', 'Half body': '半身', 'Full body': '全身', 'Side profile': '侧脸', Group: '合照', Scene: '场景',
  // trends
  "What's trending": '近期流行', 'Claude is looking…': 'Claude 正在查找…', 'Refresh ideas': '刷新灵感', 'Suggest trending briefs': '推荐流行选片需求',
  'Claude searches the web for photo styles trending on Instagram, TikTok, Xiaohongshu and Douyin and turns them into briefs. Uses Anthropic API credits; results are cached for a few hours.': 'Claude 会上网搜索 Instagram、TikTok、小红书和抖音上正流行的照片风格，并整理成选片需求。会消耗 Anthropic API 额度，结果缓存几个小时。',
  'Claude suggests trending briefs from what it knows (no live web search here).': 'Claude 根据已有知识推荐流行需求（此处没有实时联网搜索）。',
  "Couldn't get trends: {msg}": '无法获取流行趋势：{msg}', Xiaohongshu: '小红书', Douyin: '抖音', source: '来源', Use: '使用',
  'Live web search': '实时联网搜索', "From Claude's knowledge, not live data": '来自 Claude 已有知识，非实时数据', cached: '缓存',
  'est. {cost}': '约 {cost}', 'no usable ideas came back': '没有返回可用的灵感',
  'the Loupe server took too long to answer': 'Loupe 服务器响应超时', "couldn't reach the Loupe server": '无法连接 Loupe 服务器',

  // step 3
  'Step 3 · Contact sheet': '第 3 步 · 小样', 'SAMPLE SHOOT': '示例照片', '<em>{picks}</em> picks from {n} frames': '从 {n} 张中选出 <em>{picks}</em> 张',
  '{n} scenes': '{n} 个场景', '{n} bursts collapsed': '合并 {n} 组连拍', '{n} near-duplicates set aside': '{n} 张相似照片已搁置',
  'Circled frames are picks. Tap a frame to see why. Tap ＋ / ✓ to override, and Loupe learns from every change.': '圈出的是入选照片。点照片查看原因。点 ＋ / ✓ 手动调整，Loupe 会从每次改动中学习。',
  'This or that': '二选一', Cancel: '取消', 'Ask Claude again': '让 Claude 重新选', 'Select with Claude': '用 Claude 选片',
  'Stop Claude': '停止 Claude', 'Re-judge with Claude': '让 Claude 重新评估', 'Judge with Claude': '让 Claude 评估', 'Edit picks →': '修图 →',
  'Filter by shot': '按景别筛选', All: '全部', 'Shot types from Claude': '景别由 Claude 判断', 'Shot types estimated on your device': '景别由设备估算',
  '{n} asked': '需要 {n} 张', 'Claude #{n}': 'Claude 第 {n}', 'your pick': '你选的', 'Claude is choosing…': 'Claude 正在挑选…',
  'No picks yet. Try Claude again, or use local-only selection.': '还没有选片。可以让 Claude 再试一次，或使用仅本地选片。', 'No picks yet.': '还没有选片。',
  'Scene {x}': '场景 {x}', 'grouped by look (no timestamps)': '按画面分组（无时间信息）', '{n} frames': '{n} 张', 'of {n}': '/ 共 {n} 张',
  'EYES SHUT': '闭眼', 'BEST ×{n}': '最佳 ×{n}', 'DUP {n}': '相似 {n}', 'Inspect frame {n}': '查看第 {n} 张',
  'Remove from picks': '移出入选', 'Add to picks': '加入入选', 'PDF page {p} of {n}': 'PDF 第 {p} / {n} 页', 'converted from HEIC': '由 HEIC 转换',
  'Frame {n}': '第 {n} 张', Shot: '景别', Claude: 'Claude', estimated: '估算',
  'Claude ranked this #{r} of {n}.': 'Claude 排在第 {r} / {n}。',
  'Taste and face scores are estimates (similarity to your past posts, skin regions) until Claude judges this frame.': '在 Claude 评估之前，审美和人脸分数都是估算值（基于与过往作品的相似度和肤色区域）。',
  'Near-duplicate of frame {n}, which Claude ranked higher.': '与第 {n} 张相似，Claude 更看好那张。',
  'Near-duplicate of frame {n}, which scored higher.': '与第 {n} 张相似，那张得分更高。',
  'Noted. Your taste model learned from {n} comparisons.': '收到。审美模型从 {n} 次比较中学习了。',
  'No close calls left to compare.': '没有难分高下的照片需要比较了。', 'Train your taste · {n} so far': '训练审美 · 已比较 {n} 次',
  'Which one would you post?': '你会发哪一张？', Done: '完成', 'Option A': '选项 A', 'A · ← key': 'A · ← 键', 'Option B': '选项 B', 'B · → key': 'B · → 键',
  'Loupe asks about the closest calls, where your answer teaches it the most.': 'Loupe 只问最难取舍的照片，这样你的回答最有用。', Skip: '跳过',
  // Claude runs
  'Claude is finding faces in your past edits ({i}/{n})…': 'Claude 正在识别过往作品中的人脸（{i}/{n}）…',
  'Claude has judged {done} of {n} frames…': 'Claude 已评估 {done} / {n} 张…',
  'Claude access was declined, so picks use local scores only.': '已拒绝 Claude 访问，选片仅使用本地评分。',
  "Claude couldn't finish judging: {err}": 'Claude 未能完成评估：{err}',
  'Claude judged {n} frames against your past posts. Picks updated.': 'Claude 已对照你的过往作品评估了 {n} 张，选片已更新。',
  'The Loupe server answered {status}.': 'Loupe 服务器返回 {status}。', 'Checking the shoot on your device…': '正在你的设备上检查照片…',
  'Connecting to the Loupe server…': '正在连接 Loupe 服务器…', 'The Loupe server did not answer as expected.': 'Loupe 服务器的响应不正确。',
  'Compressing {n} previews and {r} past edits…': '正在压缩 {n} 张预览图和 {r} 张过往作品…', 'Compressing {n} previews…': '正在压缩 {n} 张预览图…',
  'Cancelled.': '已取消。', 'Claude is looking at {n} photos': 'Claude 正在查看 {n} 张照片',
  '(of {n}; the rest were set aside by local checks)': '（共 {n} 张，其余已被本地检查搁置）', 'next to {n} of your past edits': '并对照你的 {n} 张过往作品',
  'The Loupe server returned an unexpected answer.': 'Loupe 服务器返回了意外的结果。', 'You cancelled the Claude selection.': '你取消了 Claude 选片。',
  'The Loupe server took too long to answer.': 'Loupe 服务器响应超时。',
  "Couldn't reach the Loupe server{at}. It may be asleep, down, or not allowing this site (CORS).": '无法连接 Loupe 服务器{at}。它可能在休眠、宕机，或未允许此网站访问（CORS）。',
  'Something went wrong.': '出了点问题。', 'Local-only selection.': '仅本地选片。',
  "Claude isn't connected on this page, so these picks come from on-device scoring.": '此页面未连接 Claude，这些选片来自设备端评分。',
  'Preparing photos': '正在准备照片', 'Analyzing with Claude': 'Claude 正在分析',
  'Sent {kb} KB. This usually takes 20 to 60 seconds.': '已发送 {kb} KB，通常需要 20 到 60 秒。',
  'Selection complete.': '选片完成。', 'Claude chose {k} of {n} photos.': 'Claude 从 {n} 张中选出了 {k} 张。',
  '({n} set aside by local checks)': '（{n} 张被本地检查搁置）', '{in} in / {out} out tokens': '输入 {in} / 输出 {out} tokens', request: '请求',
  'AI selection failed.': 'AI 选片失败。', 'No photos were picked. Nothing is chosen for you until you decide.': '没有选出任何照片。在你决定之前，不会替你做选择。',
  'Try Claude again': '让 Claude 再试一次', 'Use local-only selection': '使用仅本地选片',
  "This sample was picked on your device when the page opened; Claude hasn't looked at it yet.": '这组示例在打开页面时由设备端选出，Claude 还没看过。',
  'Claude was not used for these picks.': '这些选片没有使用 Claude。',

  // step 4
  'Face proportions · used by Match my proportions': '五官比例 · 用于「匹配我的比例」',
  'Median of {n} past edits with a front-facing face.': '取 {n} 张正脸过往作品的中位数。',
  Eyes: '眼睛', Nose: '鼻子', Face: '脸型', Jaw: '下颌', 'Lower face': '下半脸',
  'width ÷ face width': '宽度 ÷ 脸宽', 'cheek width ÷ height': '颧宽 ÷ 脸长', 'lower ÷ cheek width': '下颌宽 ÷ 颧宽', 'nose-to-chin ÷ face height': '鼻底到下巴 ÷ 脸长',
  "Face shape tools need the face landmarks, which weren't found in this photo.": '脸型工具需要面部关键点，这张照片没有识别到。',
  Photo: '原图', Edited: '修后', 'Your look': '我的风格',
  'None of your past edits had a clear front-facing face yet, so only the manual shape sliders apply.': '过往作品中还没有清晰的正脸，所以只能用手动脸型滑块。',
  "Head is turned, so proportions can't be compared fairly. Auto-match is off for this photo; manual sliders still work.": '头部有转动，无法准确比较比例。这张照片不自动匹配，手动滑块仍可使用。',
  'Proportions are nudged toward the median of {n} past edits, capped to stay subtle. Main face only.': '比例会向 {n} 张过往作品的中位数轻微靠拢，幅度有上限，只作用于主脸。',
  'No face found in this photo, so Match my look leaves it unchanged.': '这张照片没有识别到人脸，「匹配我的风格」不会改动它。',
  'Judging with Claude finds faces more reliably.': '用 Claude 评估能更准确地找到人脸。',
  'Face found, but none of your past edits had a detectable face yet. Add a few where your face is visible.': '识别到人脸，但过往作品中还没有可识别的人脸。请添加几张能看到脸的照片。',
  'Face found, but too little visible skin to measure.': '识别到人脸，但可见皮肤太少，无法测量。',
  'Face: brightness {dL} · warmth {db} · rosiness {da} · {smooth}% smoothing, matched to {n} past edits.': '面部：亮度 {dL} · 暖度 {db} · 红润 {da} · 磨皮 {smooth}%，已匹配 {n} 张过往作品。',
  'Step 4 · Auto-edit': '第 4 步 · 自动修图', 'Faces edited to <em>your look</em>': '按<em>你的风格</em>修饰人像',
  'Match my look only touches faces: skin brightness, color and smoothness, and face proportions like eye, nose and face size, move toward how you retouched your past photos. The rest of each photo keeps its original tone unless you change it with the sliders. Drag the divider to compare, or enlarge to check the detail.': '「匹配我的风格」只作用于人脸：肤色亮度、颜色和光滑度，以及眼睛、鼻子和脸型等五官比例，会向你过往的修图方式靠拢。照片其余部分保持原有色调，除非你用滑块调整。拖动分隔线对比，或放大查看细节。',
  'Export all': '全部导出', 'Pick covers →': '选封面 →', BEFORE: '修前', AFTER: '修后', 'Enlarge photo to see detail': '放大查看细节', Enlarge: '放大',
  'profile · {n} refs': '档案 · {n} 张参考', 'no profile yet': '尚无档案', 'Match my look': '匹配我的风格', 'Reading the face…': '正在识别人脸…',
  'Outline detected faces': '显示识别到的人脸框', 'Face shape': '脸型', 'Adds to Match my proportions. Applies to the main face.': '叠加在「匹配我的比例」之上，只作用于主脸。',
  'Skin & photo': '皮肤与照片', 'Black & white': '黑白', Reset: '重置', 'Apply to all picks': '应用到全部入选', 'Export this photo': '导出这张',
  // edit sliders (edit.ADJUST)
  'Match my skin': '匹配我的肤色', 'Match my proportions': '匹配我的比例', 'Slim face': '瘦脸', 'V-line jaw': 'V 脸', 'Chin length': '下巴长度',
  'Eye size': '大眼', 'Nose size': '鼻子大小', 'Lip size': '嘴唇大小', 'Extra smoothing': '额外磨皮', Tint: '色调', Fade: '褪色', Grain: '颗粒',
  // zoom
  'Enlarged photo': '放大查看', Show: '显示', After: '修后', Before: '修前', Split: '对比', 'Split position': '对比线位置',
  'Zoom out': '缩小', Fit: '适合', 'Zoom in': '放大', 'Rendering full detail…': '正在渲染完整细节…', 'Close enlarged view': '关闭放大视图',
  'Scroll or pinch to zoom · drag to move · double-click to zoom in · hold B for before · Esc to close': '滚动或双指缩放 · 拖动移动 · 双击放大 · 按住 B 看修前 · Esc 关闭',
  'No face found to zoom to.': '没有可放大的人脸。', 'Rendering full size…': '正在渲染原尺寸…', 'Rendering {i}/{n}…': '正在渲染 {i}/{n}…', 'Zipping…': '正在打包…',

  // step 5
  'Step 5 · Cover': '第 5 步 · 封面', 'Finding your <em>covers</em>': '正在寻找<em>封面</em>', 'Scoring edited picks for each platform…': '正在为每个平台给修好的照片打分…',
  'Your <em>covers</em>, per platform': '各平台的<em>封面</em>',
  "Every edited pick is reframed for each app on its own: Loupe moves and zooms the crop so the eyes, face size and title space land where that feed wants them, clear of the app's buttons and captions. Then it ranks the picks on what that feed rewards.": '每张修好的照片都会为各个平台单独重新构图：Loupe 移动并缩放裁剪框，让眼睛位置、脸的大小和标题空间符合该平台的要求，并避开按钮和文字。然后按该平台偏好的特点排序。',
  'Show app UI zones': '显示应用界面遮挡区',
  "Ranking weights start from public creator guidance for each platform. Once your accounts are connected, they're retrained on the views your own covers actually got.": '排序权重来自各平台公开的创作者建议。连接账号后，会根据你的封面实际获得的浏览量重新训练。',
  'top pick': '首选', '#{i} of {n}': '第 {i} / {n}', 'Watch out: {x}.': '注意：{x}。', 'Framing rule:': '构图规则：', 'Option {n}': '选项 {n}',
  'Export {r} cover': '导出 {r} 封面', 'Rendering cover…': '正在渲染封面…',
  Instagram: 'Instagram', TikTok: 'TikTok', 'Feed / carousel cover': '动态 / 轮播封面', 'Video cover': '视频封面', 'Note cover': '笔记封面',
  'Eyes on the upper third, off the side edges the grid trims': '眼睛在上三分之一处，避开主页网格会裁掉的两侧',
  'Grid cohesion and polish matter most. Keep the subject off the side edges, since the profile grid trims them to 3:4.': '主页整体感和精致度最重要。主体不要贴边，因为主页网格会裁成 3:4。',
  'Face big and centered between the caption and the button rail': '脸要大，居中放在文案和按钮栏之间',
  'A big, readable subject in the center safe zone. Captions and buttons cover the bottom and right edges.': '主体要大、清楚，放在中央安全区。文案和按钮会遮住底部和右侧。',
  'Face centered in the safe zone, calm band up top for the title': '脸放在安全区中央，顶部留出干净的标题区',
  'Bright, saturated and clear in the center. Leave room at the top for a title overlay.': '明亮、饱和、主体居中清楚。顶部给标题留出空间。',
  'Big face low in the frame, top third left clear for title text': '脸要大、位置偏下，上三分之一留给标题文字',
  'Covers sit in a two-column feed at thumbnail size. Bright, airy frames with clean space for big title text win the tap.': '封面以缩略图出现在双列信息流里。明亮通透、留有大标题空间的画面更容易被点开。',
  'Frames well for this app': '适合这个平台的构图', 'awkward to frame for this app': '不太适合这个平台的构图',
  'Strongest overall frame': '整体最强', 'weaker frame overall': '整体较弱', 'Matches your grid': '符合你的主页风格', 'off-look for your grid': '与你的主页风格不搭',
  'Subject reads instantly': '主体一眼可见', 'subject is small': '主体偏小', 'Reads at thumbnail size': '缩略图也看得清', 'muddy at thumbnail size': '缩略图下看不清',
  'High contrast': '高对比', 'flat contrast': '对比偏平', 'Color pops in feed': '在信息流中色彩抢眼', 'quiet color': '色彩安静',
  'Clean space for a title': '有干净的标题空间', 'busy top, little room for text': '顶部杂乱，不便放字', 'Subject clear of app UI': '主体避开了界面遮挡',
  'subject runs under app UI': '主体被界面遮挡', 'Bright and airy': '明亮通透', 'on the dark side': '偏暗',
  'No face found: framed on the strongest subject': '未识别到人脸：按最突出的主体构图', 'Eyes at {p}% height': '眼睛在 {p}% 高度', 'face fills {p}%': '脸占 {p}%', '{p}% zoom': '放大 {p}%',

  // accounts
  'Signed in as {name}': '已登录：{name}', 'Sign out': '退出登录', 'Sign in with Google': '使用 Google 登录',
  "This browser has {n} past edits that aren't in your account yet.": '这个浏览器里有 {n} 张过往作品还没加入你的账号。',
  'Add them to keep them on every device where you sign in. The copy in this browser stays as it is.': '加入后，在任何登录的设备上都能使用。这个浏览器里的副本保持不变。',
  'Add to my account': '加入我的账号', 'Not now': '暂不', 'Added {n} photos to your account.': '已将 {n} 张照片加入你的账号。',
  'Saved to your account': '已保存到账号', 'Saved in this browser. Sign in to sync.': '已保存在此浏览器。登录后可同步。', 'Saved in this browser': '已保存在此浏览器',
  '✓ Saved to your account. It loads automatically on every device where you sign in. Only small thumbnails and measurements are kept, never the original files.': '✓ 已保存到你的账号，在任何登录的设备上都会自动加载。只保存小缩略图和测量数据，从不保存原图。',
  'Saved in this browser only. Sign in with Google to keep your profile on every device.': '目前只保存在这个浏览器。用 Google 登录，就能在所有设备上使用你的档案。',
  '{used} of {limit} today': '今日已用 {used}/{limit}', 'Picked with your saved aesthetic and past choices.': '已参考你保存的审美偏好和过往选择。', 'Picked with your saved aesthetic.': '已参考你保存的审美偏好。',
  "Couldn't start Google sign-in: {err}": '无法开始 Google 登录：{err}',
  "Couldn't load your account's profile ({err}). Showing this browser's copy.": '无法加载账号中的档案（{err}），先显示这个浏览器里的副本。',
  // your aesthetic
  'Your aesthetic': '我的审美', 'Tell Claude what you like. It follows these every time it picks; a brief can still ask for something different.': '告诉 Claude 你喜欢什么。每次选片它都会遵循；单次需求仍可另外指定。',
  'In your words': '用你的话说', 'e.g. I like natural light and real laughs, not posed smiles': '例如：喜欢自然光和真实的笑，不要摆拍的假笑',
  'Looks you like': '喜欢的风格', 'Shots you like': '喜欢的景别', 'Always avoid': '一定要避免', 'Where you post': '发布平台',
  'bright & airy': '明亮通透', 'soft & muted': '柔和低饱和', 'black & white': '黑白', 'clean girl': '干净韩系', 'old money': '老钱风', 'HK retro': '港风',
  'Japanese film': '日系胶片', 'French chic': '法式', 'Maillard tones': '美拉德', 'dopamine colors': '多巴胺撞色', 'dark academia': '暗黑学院', editorial: '高级杂志感',
  'closed eyes': '闭眼', 'motion blur': '拍糊', 'cut-off heads': '头被切掉', 'busy backgrounds': '背景杂乱', 'heavy filters': '重滤镜',
  'awkward expressions': '表情尴尬', 'harsh shadows': '生硬阴影', 'tilted horizons': '地平线歪斜',

  // uploads, saving, misc
  'Converting {what}…': '正在转换 {what}…', "Couldn't read {n} files ({names}).": '有 {n} 个文件无法读取（{names}）。',
  'PDF: only the first {max} pages were added ({skipped} skipped).': 'PDF：只添加了前 {max} 页（跳过 {skipped} 页）。',
  'Saving to your profile {i}/{n}': '正在保存到档案 {i}/{n}', 'Profile storage is full. {saved} of {n} new photos were saved.': '档案存储已满。{n} 张新照片中保存了 {saved} 张。',
  "Couldn't save {name} to your profile.": '无法将 {name} 保存到档案。', 'Saved {name}': '已保存 {name}', "Couldn't save {name}: {err}": '无法保存 {name}：{err}',
  Reading: '读取中', 'Reading sample': '读取示例', Analyzing: '分析中', 'Analyzing sample': '分析示例',
  'Deleting your profile…': '正在删除档案…', "Couldn't delete everything. Try again.": '没能全部删除，请重试。', 'Profile deleted.': '档案已删除。',
  "Couldn't remove {name}.": '无法移除 {name}。', 'Applied to {n} picks': '已应用到 {n} 张入选',
};

const DICT = { zh: ZH };
