import type { NextConfig } from "next";

// 전 경로 보안 헤더. script-src CSP는 nonce가 필요해 정적 렌더를 깨므로 넣지 않는다
const SECURITY_HEADERS = [
  // 클릭재킹: 다른 사이트가 iframe으로 승인 버튼을 덮어씌우지 못하게 (X-Frame-Options는 구형 브라우저용)
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // 초대 토큰이 경로(/invites/[token])에 있으므로 외부로 경로를 넘기지 않는다
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
};

export default nextConfig;
