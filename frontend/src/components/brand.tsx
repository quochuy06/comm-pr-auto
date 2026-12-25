import Link from "next/link";
import { Layers } from "lucide-react";

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-icon">
        <Layers size={23} />
      </span>
      PR Workspace
    </span>
  );
}

export function PublicLinks({ showLogin = true }: { showLogin?: boolean }) {
  return (
    <nav className="public-links" aria-label="Thông tin ứng dụng">
      <Link href="/privacy">Quyền riêng tư</Link>
      <Link href="/terms">Điều khoản</Link>
      <Link href="/data-deletion">Xóa dữ liệu</Link>
      {showLogin && <Link href="/login">Đăng nhập</Link>}
    </nav>
  );
}

const palettes = [
  ["#f1d4ae", "#fff2c9", "#da8954", "#9a4c34", "#482b29", "#fff0d7"],
  ["#c6e4dd", "#fff0b9", "#70a49b", "#3d716e", "#133f41", "#fff4cd"],
  ["#f7c9c4", "#fff3cf", "#c96b5b", "#93404c", "#542540", "#ffe8df"],
];

// Decorative artwork only. Post previews always use their own media.
export function CoffeeIllustration({ variant = 1 }: { variant?: number }) {
  const [sky, sun, far, hill, near, cup] = palettes[variant % palettes.length];
  return (
    <svg
      className="coffee-art"
      aria-hidden="true"
      viewBox="0 0 660 280"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="660" height="280" fill={sky} />
      <circle cx="425" cy="108" r="79" fill={sun} />
      <path d="M0 130Q98 37 200 99T400 131T660 67V280H0Z" fill={far} />
      <path d="M0 117 Q96 113 212 175T470 157T660 119V280H0Z" fill={hill} />
      <path d="M0 186Q170 120 361 201T660 150V280H0Z" fill={near} />
      <ellipse cx="337" cy="236" rx="131" ry="14" fill={hill} />
      <path
        d="M402 142C500 108 453 215 391 200"
        stroke={cup}
        strokeWidth="14"
        fill="none"
      />
      <path d="M236 128Q241 238 325 238Q407 238 413 128" fill={cup} />
      <ellipse
        cx="324"
        cy="128"
        rx="88"
        ry="18"
        fill={near}
        stroke={cup}
        strokeWidth="6"
      />
      <path
        d="M316 93C351 63 284 60 326 22M340 90Q365 74 346 54"
        fill="none"
        stroke={cup}
        strokeWidth="5"
        strokeLinecap="round"
      />
      {Array.from({ length: 8 }, (_, i) => (
        <path
          key={i}
          fill={near}
          transform={`translate(${i < 4 ? i * 49 : 613 - (i - 4) * 37} 213) scale(${0.55 + ((i * 7) % 5) / 6})`}
          d="M0 0L-23 0L-9 -28H-19L-7 -54H-15L0 -92L15 -54H7L19 -28H9L23 0Z"
        />
      ))}
    </svg>
  );
}
