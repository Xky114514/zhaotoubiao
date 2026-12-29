import { readFileSync } from 'node:fs'

const school = readFileSync(new URL('./delivery.md', import.meta.url), 'utf8')

// These are source documents, not match results. Dates stay fixed across daily refreshes.
export function demoNotices(start) {
  const day = (offset) => new Date(start + offset * 86400000).toISOString().slice(0, 10)
  const full = (id, title, place, budget, days, content, tail = '') => ({
    id,
    title,
    markdown:
      '# ' +
      title +
      '\n\n项目名称：' +
      title +
      '\n项目地点：' +
      place +
      '\n采购预算：' +
      budget +
      ' 万元\n投标截止时间：' +
      day(days) +
      ' 09:30\n\n## 资格要求\n投标人须具备有效的食品经营许可证。\n\n' +
      content +
      '\n\n' +
      tail,
  })
  const produce =
    '## 采购需求\n供应商按清单配送蔬菜、水果及粮油。每日 08:00 前送达食堂。\n按批次提供产地和检测证明，不合格产品须在 2 小时内换货。'
  const rubric =
    '## 技术评分标准\n| 序号 | 评审因素 | 分值 | 评分标准 |\n| --- | --- | --- | --- |\n| 1 | 配送方案 | 30 | 按车辆调度、保鲜和准点率保障措施评分。 |\n| 2 | 质量追溯 | 20 | 审核检测、批次记录和召回流程。 |\n\n## 投标文件组成\n1. 配送方案\n2. 质量追溯方案'
  return [
    full('yunxi', '云溪实验学校食材配送服务', '深圳市南山区', 328, 6, school),
    full(
      'songhu',
      '松湖科技园职工食堂生鲜采购',
      '东莞市松山湖',
      185,
      9,
      '## 采购需求\n采购品类：肉类、蔬菜、水果。\n配送车辆须至少 2 辆冷藏车。\n每日上午 07:30 前送达园区，按批次提交检测报告。',
      rubric,
    ),
    full('qingtang', '清塘社区长者食堂果蔬及粮油采购', '深圳市福田区', 68, 12, produce, rubric),
    {
      id: 'wan',
      title: '湾区中心医院食堂副食品统一配送',
      summary:
        '项目地点：深圳市宝安区\n采购预算：460 万元\n投标截止时间：' +
        day(14) +
        ' 14:00\n采购品类：蔬菜、鲜蛋、肉类。每日 07:30 前送达，具体资格条件详见招标文件。',
    },
    full(
      'huadu',
      '花都区中小学集中供餐冷链配送',
      '广州市花都区',
      820,
      16,
      '## 采购需求\n采购品类：肉类、水产、乳制品。\n每日 07:00 前送达各学校。\n须配备至少 8 辆冷藏车，随车提交温度记录。',
      rubric,
    ),
    {
      ...full('hewan', '河湾中学食堂蔬菜采购', '深圳市南山区', 96, -16, produce, rubric),
      award: {
        winner: '粤鲜供应链',
        date: day(-3),
        amount: '92.6 万元',
        source: '河湾中学采购结果公告（模拟）',
      },
    },
  ]
}
