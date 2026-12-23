// B-014 기본 가맹점 사전 (코드 상수 · 일반 정보라 공개 리포에 있어도 됨, settings 에 넣지 않음).
// [키워드, 카테고리 id]. 매칭은 정규화 가맹점명이 키워드를 포함하는지(가장 긴 키워드 우선).
// 영문 3자 이하 키워드(CU, KT, SKT …)는 오매칭을 줄이려고 "정규화 가맹점명이 그 키워드로 시작하고 바로 뒤가 영문이 아닐 때"만 맞는다.
export const MERCHANT_DICTIONARY = [
  // 카페·간식
  ['스타벅스', 'cafe'], ['starbucks', 'cafe'], ['투썸', 'cafe'], ['메가커피', 'cafe'], ['메가mgc', 'cafe'],
  ['이디야', 'cafe'], ['컴포즈', 'cafe'], ['빽다방', 'cafe'], ['할리스', 'cafe'], ['커피빈', 'cafe'],
  ['폴바셋', 'cafe'], ['파스쿠찌', 'cafe'], ['공차', 'cafe'], ['배스킨', 'cafe'], ['던킨', 'cafe'],
  ['파리바게뜨', 'cafe'], ['뚜레쥬르', 'cafe'], ['카페', 'cafe'], ['커피', 'cafe'],
  // 외식·배달
  ['배달의민족', 'dining'], ['배민', 'dining'], ['쿠팡이츠', 'dining'], ['요기요', 'dining'], ['맥도날드', 'dining'],
  ['버거킹', 'dining'], ['롯데리아', 'dining'], ['맘스터치', 'dining'], ['김밥', 'dining'], ['교촌', 'dining'],
  ['bbq', 'dining'], ['식당', 'dining'], ['치킨', 'dining'],
  // 식비(장보기)
  ['이마트', 'food'], ['홈플러스', 'food'], ['롯데마트', 'food'], ['마켓컬리', 'food'], ['컬리', 'food'],
  ['쿠팡', 'food'], ['노브랜드', 'food'], ['트레이더스', 'food'], ['코스트코', 'food'], ['하나로마트', 'food'],
  ['마트', 'food'],
  // 생활용품(편의점 등)
  ['gs25', 'living'], ['cu', 'living'], ['세븐일레븐', 'living'], ['이마트24', 'living'], ['다이소', 'living'], ['오늘의집', 'living'],
  // 교통
  ['카카오t', 'transport'], ['티머니', 'transport'], ['코레일', 'transport'], ['srt', 'transport'],
  ['택시', 'transport'], ['고속버스', 'transport'], ['지하철', 'transport'],
  // 통신·구독
  ['skt', 'telecom'], ['sk텔레콤', 'telecom'], ['kt', 'telecom'], ['lg유플러스', 'telecom'], ['lgu', 'telecom'],
  ['넷플릭스', 'telecom'], ['netflix', 'telecom'], ['유튜브', 'telecom'], ['youtube', 'telecom'],
  ['디즈니플러스', 'telecom'], ['티빙', 'telecom'], ['웨이브', 'telecom'], ['멜론', 'telecom'],
  // 자동차
  ['주유소', 'car'], ['gs칼텍스', 'car'], ['sk에너지', 'car'], ['에쓰오일', 'car'], ['soil', 'car'],
  ['현대오일뱅크', 'car'], ['하이패스', 'car'], ['주차', 'car'],
  // 의료·건강
  ['약국', 'health'], ['병원', 'health'], ['의원', 'health'], ['치과', 'health'], ['한의원', 'health'],
  // 쇼핑·미용
  ['올리브영', 'shopping'], ['무신사', 'shopping'], ['유니클로', 'shopping'], ['지그재그', 'shopping'],
  // 문화·여가
  ['cgv', 'culture'], ['메가박스', 'culture'], ['롯데시네마', 'culture'], ['야놀자', 'culture'], ['여기어때', 'culture'],
  // 관리비·공과금 / 보험
  ['관리비', 'utility'], ['한국전력', 'utility'], ['도시가스', 'utility'], ['보험', 'insurance'],
  // 수입
  ['급여', 'salary'], ['월급', 'salary'], ['상여', 'bonus'], ['이자', 'interest'], ['배당', 'interest'],
  // 저축
  ['적금', 'deposit'], ['예금', 'deposit'], ['청약', 'subscription_saving'], ['증권', 'invest'],
  ['연금저축', 'pension'], ['irp', 'pension'],
];
