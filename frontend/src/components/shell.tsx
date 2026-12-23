"use client";
import { createContext, useRef, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  FolderOpen,
  ListChecks,
  MessagesSquare,
  ShieldAlert,
  Bell,
  Settings,
  LogOut,
  Menu,
  Search,
  X,
  Coffee,
  Cpu,
  CalendarDays,
  SquarePen,
  Files,
  ChartNoAxesCombined,
  BookOpen,
  Clapperboard,
  Workflow,
  MessageCircle,
} from "lucide-react";
import { Brand } from "./brand";
import { api, send } from "@/lib/api";
import type { User } from "@/lib/types";
const AuthContext = createContext<User | null>(null);
export const useAuth = () => useContext(AuthContext);
const publicPaths = new Set(["/login", "/privacy", "/terms", "/data-deletion"]);
const groups = [
  {
    name: "Không gian làm việc",
    items: [
      { href: "/", label: "Tổng quan", icon: LayoutDashboard },
      { href: "/campaigns", label: "Chiến dịch", icon: FolderOpen },
      { href: "/planning", label: "Kế hoạch & lịch đăng", icon: CalendarDays },
    ],
  },
  {
    name: "Nội dung",
    items: [
      { href: "/studio", label: "Studio bài viết", icon: SquarePen },
      { href: "/studio/video", label: "Video Studio", icon: Clapperboard },
      { href: "/knowledge", label: "Tri thức thương hiệu", icon: BookOpen },
      {
        href: "/knowledge/documents",
        label: "Tài liệu & hỏi đáp",
        icon: Files,
      },
    ],
  },
  {
    name: "Kiểm duyệt",
    items: [
      { href: "/approval", label: "Duyệt bài", icon: ListChecks },
      { href: "/replies", label: "Duyệt phản hồi", icon: MessagesSquare },
      { href: "/alerts", label: "Cảnh báo rủi ro", icon: ShieldAlert },
    ],
  },
  {
    name: "Quản lý",
    items: [
      {
        href: "/insights",
        label: "Chuyển thể & báo cáo",
        icon: ChartNoAxesCombined,
      },
      { href: "/settings/automation", label: "Tự động hóa", icon: Workflow },
      { href: "/settings/ai", label: "Trạng thái AI", icon: Cpu },
      { href: "/settings", label: "Cài đặt", icon: Settings },
    ],
  },
];
const destinations = [
  ...groups.flatMap((group) => group.items),
  { href: "/studio/pr", label: "Bình luận PR", icon: MessageCircle },
];

function Navigation({ user, close }: { user: User; close?: () => void }) {
  const pathname = usePathname();
  const active = pathname === "/studio/pr" ? "/studio" : pathname;
  return (
    <div className="sidebar">
      <div className="brand-row">
        <Link href="/" onClick={close}>
          <Brand />
        </Link>
        {close && (
          <button
            className="icon-button"
            aria-label="Đóng menu"
            onClick={close}
          >
            <X />
          </button>
        )}
      </div>
      <nav aria-label="Điều hướng chính">
        {groups.map(({ name, items }) => (
          <div key={name}>
            <div className="nav-label">{name}</div>
            {items.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={close}
                aria-current={
                  pathname === href
                    ? "page"
                    : active === href
                      ? "location"
                      : undefined
                }
                className={active === href ? "nav-link active" : "nav-link"}
              >
                <Icon size={19} />
                {label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <div className="account row">
        <span className="user-avatar">{user.name.slice(0, 1)}</span>
        <div>
          <strong>{user.name}</strong>
          <small className="muted block">
            {
              {
                ADMIN: "Quản trị viên",
                EDITOR: "Biên tập viên",
                REVIEWER: "Người duyệt",
              }[user.role]
            }
          </small>
        </div>
      </div>
    </div>
  );
}

function PageSearch() {
  const ref = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const normalize = (s: string) =>
    s
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replaceAll("đ", "d");
  const results = destinations.filter((item) =>
    normalize(item.label).includes(normalize(query.trim())),
  );
  return (
    <>
      <button
        className="icon-button"
        aria-label="Tìm trang"
        aria-haspopup="dialog"
        onClick={() => {
          ref.current?.showModal();
          search.current?.focus();
        }}
      >
        <Search size={20} />
      </button>
      <dialog
        className="page-search"
        aria-label="Tìm trang"
        ref={ref}
        onClose={() => setQuery("")}
      >
        <div className="row">
          <input
            ref={search}
            type="search"
            placeholder="Tìm trang…"
            aria-label="Tên trang"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className="icon-button"
            aria-label="Đóng tìm kiếm"
            onClick={() => ref.current?.close()}
          >
            <X />
          </button>
        </div>
        {!results.length && (
          <p className="muted mt">Không tìm thấy trang phù hợp.</p>
        )}
        {results.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="nav-link"
            onClick={() => ref.current?.close()}
          >
            <Icon size={18} />
            {label}
          </Link>
        ))}
      </dialog>
    </>
  );
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState("");
  useEffect(() => {
    if (publicPaths.has(pathname)) return;
    let active = true;
    api<User>("/auth/me")
      .then((u) => {
        if (active) {
          setUser(u);
          setAuthError("");
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
          router.replace("/login");
        }
      });
    return () => {
      active = false;
    };
  }, [pathname, router]);
  useEffect(() => {
    const expired = () => {
      setUser(null);
      router.replace("/login");
    };
    window.addEventListener("comm:unauthorized", expired);
    return () => window.removeEventListener("comm:unauthorized", expired);
  }, [router]);
  if (publicPaths.has(pathname)) return children;
  if (!user)
    return <div className="center-screen">Đang kiểm tra phiên đăng nhập…</div>;
  return (
    <AuthContext.Provider value={user}>
      <div className="app-shell">
        <a href="#workspace-content" className="skip-nav">
          Bỏ qua menu
        </a>
        <aside className="desktop-nav">
          <Navigation user={user} />
        </aside>
        <dialog
          className="drawer"
          ref={drawer}
          aria-label="Menu chính"
          onClick={(e) => {
            if (e.target === e.currentTarget) drawer.current?.close();
          }}
        >
          <Navigation user={user} close={() => drawer.current?.close()} />
        </dialog>
        <div className="workspace">
          <header className="topbar">
            <div className="row">
              <button
                className="icon-button menu-toggle"
                aria-label="Mở menu"
                aria-haspopup="dialog"
                onClick={() => drawer.current?.showModal()}
              >
                <Menu />
              </button>
              <span className="brand-cafe">
                <Coffee size={19} />
              </span>
              <strong>Hiên Cà Phê</strong>
              <span className="crumb">
                {destinations.find((item) => item.href === pathname)?.label}
              </span>
            </div>
            <div className="row tools">
              <PageSearch />
              <Link
                href="/alerts"
                aria-label="Cảnh báo rủi ro"
                className="icon-button"
              >
                <Bell size={20} />
              </Link>
              <span className="user-avatar" title={user.name}>
                {user.name.slice(0, 1)}
              </span>
              <button
                className="icon-button"
                aria-label="Đăng xuất"
                onClick={async () => {
                  try {
                    await send("/auth/logout");
                    setUser(null);
                    router.replace("/login");
                  } catch {
                    setAuthError("Đăng xuất chưa thành công. Hãy thử lại.");
                  }
                }}
              >
                <LogOut size={18} />
              </button>
            </div>
          </header>
          <main className="main-content" id="workspace-content" tabIndex={-1}>
            {authError && <p className="notice error">{authError}</p>}
            {children}
          </main>
          <footer className="footer">
            PR Workspace · Bài viết lên Facebook theo lịch đã xác nhận. Phản hồi
            theo mẫu được quản trị viên bật trước; trường hợp khác cần người
            duyệt.
          </footer>
        </div>
      </div>
    </AuthContext.Provider>
  );
}
