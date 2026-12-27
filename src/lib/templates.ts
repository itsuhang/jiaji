import type { CustomTemplate } from "./types";

export interface SummaryTemplate {
  id: string;
  name: string;
  /** 卡片/标签上的一句话说明 */
  tagline: string;
  /** 用于区分模板的色系 key */
  tone: "sienna" | "sage" | "ochre" | "plum" | "slate" | "teal";
  instruction: string;
  builtin: boolean;
}

export const BUILTIN_TEMPLATES: SummaryTemplate[] = [
  {
    id: "general",
    name: "通用纪要",
    tagline: "摘要、要点、结论与待办",
    tone: "sienna",
    builtin: true,
    instruction: `请按以下结构输出（使用二级标题 ##）：

## 一句话摘要
用一两句话概括这次谈话的核心。

## 讨论要点
按主题分点展开，每个要点写清来龙去脉和关键细节，不要只写空泛的概括。

## 结论与决定
列出已经明确达成的共识或决定；没有则写“本次未形成明确决定”。

## 待办事项
用 Markdown 表格列出：| 事项 | 负责人 | 截止时间 | 备注 |。逐字稿没有提到的字段写“未提及”；没有待办则写“暂无”。

## 值得记住的话
摘录 1–5 句有代表性的原话，尽量标注大致时间（如 12:30）。`,
  },
  {
    id: "actions",
    name: "行动项",
    tagline: "谁、做什么、什么时候",
    tone: "sage",
    builtin: true,
    instruction: `这是一次以“落实事情”为重点的整理。请按以下结构输出：

## 行动项清单
用 Markdown 表格列出所有需要去做的事：| 事项 | 负责人 | 截止时间 | 备注 |
- 负责人、截止时间没有明确说到的写“未定”，不要编造。
- 按优先级或时间顺序排列，表格保持 4 列即可，不要加序号列。

## 已经决定的事
列出已经拍板的决定及其背景。

## 待确认
列出讨论中没有结论、需要之后再定的事项，以及卡在哪里。

## 下一步
用 1–3 句话说明接下来最先要做的动作。`,
  },
  {
    id: "family",
    name: "家庭会议",
    tagline: "议题、意见、共识与分工",
    tone: "ochre",
    builtin: true,
    instruction: `这是一次家庭会议记录。请用温和、务实的中文按以下结构输出：

## 本次议题
列出讨论到的每个议题。

## 大家的意见
按议题归纳每个人（或各方）的主要想法，尽量保留具体理由和顾虑；姓名听不清时用“一位家人”指代。

## 达成的共识
写清最终一致同意的安排；没有则写“暂未达成一致”。

## 分工与时间
用 Markdown 表格列出：| 事项 | 谁来做 | 什么时候 | 备注 |。

## 下次再议
列出留待下次讨论的问题或需要继续跟进的事。`,
  },
  {
    id: "growth",
    name: "成长记录",
    tagline: "孩子与家人的闪光时刻",
    tone: "plum",
    builtin: true,
    instruction: `这是一段关于孩子或家人成长的谈话记录，请用温暖、细腻的笔触输出：

## 今天的近况
记录谈话中提到的生活、学习或工作近况，保留具体细节。

## 闪光点
记录值得高兴的进步、努力和优点，越具体越好。

## 需要留意的事
记录担心、困惑或需要大人/家人支持的地方。

## 说过的原话
摘录 1–5 句有趣、可爱或重要的话（尽量是原话，并注明大概是谁说的）。

## 下一步陪伴计划
列出接下来可以一起做的事或约定；没有提到则写“暂无明确约定”。`,
  },
  {
    id: "study",
    name: "学习笔记",
    tagline: "概念、要点、例子与疑问",
    tone: "slate",
    builtin: true,
    instruction: `这是一段学习/讲座/分享类记录。请按以下结构整理成便于复习的笔记：

## 主题
一句话说明讲了什么。

## 核心内容
分点整理主要观点和脉络，保留关键的数字、定义和论证过程。

## 关键概念
列出重要术语并用一两句话解释（表格：| 概念 | 解释 |）。

## 例子与方法
记录讲到的例子、方法和实际应用。

## 疑问与待查
列出没有讲清或值得继续查证的问题。

## 复习清单
用 3–6 条可自测的问题或要点帮助回顾。`,
  },
  {
    id: "chat",
    name: "聊天记录",
    tagline: "聊了什么、家人近况与约定",
    tone: "teal",
    builtin: true,
    instruction: `这是一次随意的家人/朋友聊天记录。请按以下结构输出：

## 聊了些什么
按话题分点记录聊天的主要内容，保留有趣的细节。

## 重要信息
记录谈话中提到的近况、计划、健康、出行等重要事实，尽量具体。

## 大家提到的
梳理谈话中出现的人、地点、事情以及彼此的关系（如能从上下文判断）。

## 约定与待办
用 Markdown 表格列出：| 事项 | 负责人 | 时间 | 备注 |。

## 值得记住的话
摘录 1–5 句有意思或暖心的原话。`,
  },
];

export function templateTone(tone: SummaryTemplate["tone"]): string {
  return `var(--tone-${tone})`;
}

export function builtinTemplate(id: string): SummaryTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.id === id);
}

export function customTemplateToSummaryTemplate(c: CustomTemplate): SummaryTemplate {
  return {
    id: `custom:${c.id}`,
    name: c.name,
    tagline: "自定义模板",
    tone: "sienna",
    instruction: c.instruction,
    builtin: false,
  };
}

/** 内置模板 + 用户自定义模板 */
export function listTemplates(customTemplates: CustomTemplate[]): SummaryTemplate[] {
  return [...BUILTIN_TEMPLATES, ...customTemplates.map(customTemplateToSummaryTemplate)];
}

export function findTemplate(
  id: string,
  customTemplates: CustomTemplate[],
): SummaryTemplate | undefined {
  return listTemplates(customTemplates).find((t) => t.id === id);
}

export function templateName(id: string, customTemplates: CustomTemplate[]): string {
  return findTemplate(id, customTemplates)?.name ?? id;
}
