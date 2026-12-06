export type BudgetTier = {
  id: string
  label: string
  min: number
  max: number | null
  messagePool: string[]
  menuPool: string[]
}

import type { Entry } from '../lib'

export const budgetTiers: BudgetTier[] = [
  {
    id: 'tight',
    label: 'ㅜㅜ',
    min: 0,
    max: 4000,
    messagePool: [
      '편의점 갈까요?',
      '빵이나 먹죠.',
      '컵라면이 오늘의 왕이에요.',
    ],
    menuPool: ['컵라면', '김밥', '샌드위치', '빵', '편의점 도시락'],
  },
  {
    id: 'low',
    label: '아…',
    min: 4000,
    max: 8000,
    messagePool: [
      '가성비 한 끼로 버텨볼까요?',
      '김밥이나 든든하게 먹어요.',
      '오늘은 저렴하고 빠르게 해결해요.',
    ],
    menuPool: ['김밥', '컵밥', '샌드위치', '카레', '도시락'],
  },
  {
    id: 'mid',
    label: '소소',
    min: 8000,
    max: 15000,
    messagePool: [
      '소소하게 든든한 한 끼 어때요?',
      '덮밥이나 반찬 하나로 충분해요.',
      '오늘은 무난하게 밥 한 끼 먹어요.',
    ],
    menuPool: ['제육볶음', '돈까스', '덮밥', '카레', '치킨마요'],
  },
  {
    id: 'high',
    label: '넉넉',
    min: 15000,
    max: 25000,
    messagePool: [
      '오늘은 브런치로 한 번 즐겨볼까요?',
      '가볍지만 만족스러운 메뉴 어때요?',
      '넉넉한 예산으로 든든하게 먹어요.',
    ],
    menuPool: ['브런치', '샐러드', '파스타', '돈까스', '쌈밥'],
  },
  {
    id: 'luxury',
    label: '부유',
    min: 25000,
    max: null,
    messagePool: [
      '오늘은 장어덮밥 어때요?',
      '오늘은 우아하게 브런치 어때요?',
      '한 끼 제대로 즐겨도 괜찮은 날이에요.',
    ],
    menuPool: ['장어덮밥', '브런치', '파스타', '스테이크', '정식'],
  },
]

export const fallbackMealSuggestion = {
  title: '오늘 뭐 먹을까요?',
  summary: '예산과 최근 식비 패턴을 기준으로 추천해요.',
}

export function resolveTier(amount: number): BudgetTier {
  return budgetTiers.find((tier) => amount >= tier.min && (tier.max === null || amount < tier.max)) ?? budgetTiers[budgetTiers.length - 1]
}

function recentPatterns(entries: Entry[]) {
  const recent = [...entries].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30)
  const cafeCount = recent.filter((e) => /카페|커피|coffee|cafe/i.test(e.merchant) || e.item === '음료').length
  const heartyCount = recent.filter((e) => /덮밥|돈까스|제육|김밥|카레|브런치|파스타|정식|쌈밥/i.test(e.merchant) || e.item === '식대').length
  const cafeNames = recent
    .filter((e) => /카페|커피|coffee|cafe/i.test(e.merchant))
    .map((e) => e.merchant.trim())
    .filter(Boolean)
  const topCafe = cafeNames.length ? [...new Set(cafeNames)].sort((a, b) => cafeNames.filter((x) => x === b).length - cafeNames.filter((x) => x === a).length)[0] : ''
  return { recent, cafeCount, heartyCount, topCafe }
}

export type RecommendationContext = { weekend: boolean; todayMealCount: number }

export function pickMealSuggestion(amount: number, entries: Entry[] = [], seed = 0, context?: RecommendationContext) {
  if (context?.weekend) {
    const weekendMessages = context.todayMealCount > 0
      ? ['주말 식사는 여유 있게 골라볼까요?', '오늘은 집밥이나 외식 중 편한 쪽으로 가볼까요?', '주말엔 식사에 조금 여유를 줘도 좋아요.']
      : ['주말엔 집밥이나 맛집 하나 어때요?', '오늘은 외식이나 배달로 한 끼 여유 있게 즐겨보세요.', '주말 식사는 편한 메뉴로 가볍게 골라볼까요?']
    const weekendMenus = context.todayMealCount > 0
      ? ['외식', '브런치', '집밥', '배달']
      : ['브런치', '외식', '배달', '집밥']
    const index = Math.abs((seed + Math.round(amount)) % weekendMessages.length)
    const menuIndex = Math.abs((seed + Math.round(amount * 3)) % weekendMenus.length)
    return {
      title: fallbackMealSuggestion.title,
      summary: '주말에는 예산과 상관없이 선택이 좀 더 자유로운 날이에요.',
      tier: resolveTier(amount).label,
      message: weekendMessages[index],
      menu: weekendMenus[menuIndex],
      topCafe: '',
    }
  }

  const tier = resolveTier(amount)
  const { cafeCount, heartyCount } = recentPatterns(entries)
  const messagePool = [...tier.messagePool]
  const menuPool = [...tier.menuPool]

  if (cafeCount >= 3) {
    menuPool.unshift('제육볶음', '김치찌개', '덮밥')
  }
  if (heartyCount >= 4) {
    menuPool.unshift('샐러드', '브런치', '김밥')
  }
  if (amount >= 25000 && tier.id !== 'luxury') {
    menuPool.unshift('브런치', '파스타', '정식')
  }

  const index = Math.abs((seed + Math.round(amount)) % messagePool.length)
  const menuIndex = Math.abs((seed + Math.round(amount * 3)) % menuPool.length)

  return {
    title: fallbackMealSuggestion.title,
    summary: fallbackMealSuggestion.summary,
    tier: tier.label,
    message: messagePool[index],
    menu: menuPool[menuIndex],
    topCafe: '',
  }
}
