// 기본 멤버·카테고리 (prd §6.2, §6.3). 최초 실행 시 settings 생성에 사용.
import { SCHEMA_VERSION } from './version.js';

export const DEFAULT_MEMBERS = {
  husband: { name: '남편', color: '#4A7BD0' },
  wife: { name: '아내', color: '#E0708A' },
  joint: { name: '공동', color: '#5BAE7C' },
};

// [id, name, icon, fixedDefault]
const INCOME = [
  ['salary', '급여', '💼', true],
  ['bonus', '상여·성과급', '🎉', false],
  ['side', '부수입', '🧾', false],
  ['interest', '이자·배당', '🏦', false],
  ['gift_in', '용돈·축의금 받음', '🎁', false],
  ['income_etc', '기타수입', '➕', false],
];

const EXPENSE = [
  ['housing', '주거(월세·대출이자)', '🏠', true],
  ['utility', '관리비·공과금', '💡', true],
  ['telecom', '통신·구독', '📱', true],
  ['insurance', '보험', '🛡️', true],
  ['food', '식비(장보기)', '🛒', false],
  ['dining', '외식·배달', '🍽️', false],
  ['cafe', '카페·간식', '☕', false],
  ['living', '생활용품', '🧴', false],
  ['transport', '교통', '🚇', false],
  ['car', '자동차(주유·보험·정비)', '🚗', false],
  ['shopping', '쇼핑·의류·미용', '🛍️', false],
  ['health', '의료·건강', '🏥', false],
  ['culture', '문화·여가·여행', '🎬', false],
  ['family', '경조사·양가', '💐', false],
  ['allowance', '개인 용돈', '👛', true],
  ['education', '교육·자기계발', '📚', false],
  ['pet', '반려동물', '🐾', false],
  ['tax', '세금·수수료', '🧮', false],
  ['expense_etc', '기타지출', '➖', false],
];

const SAVING = [
  ['deposit', '예·적금', '🐷', true],
  ['subscription_saving', '주택청약', '🏡', true],
  ['invest', '투자(주식·ETF)', '📈', false],
  ['pension', '연금(IRP·연금저축)', '🧓', true],
  ['saving_etc', '기타저축', '💰', false],
];

function build(type, rows) {
  return rows.map(([id, name, icon, fixedDefault], i) => ({
    id, type, name, icon, fixedDefault, order: i + 1, hidden: false,
  }));
}

export function defaultCategories() {
  return [...build('income', INCOME), ...build('expense', EXPENSE), ...build('saving', SAVING)];
}

export function createDefaultSettings(nowIso) {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: nowIso,
    members: JSON.parse(JSON.stringify(DEFAULT_MEMBERS)),
    categories: defaultCategories(),
    budget: { monthlyExpense: null, monthlySaving: null, byCategory: {} },
    rules: [],
    recurring: [],
  };
}
