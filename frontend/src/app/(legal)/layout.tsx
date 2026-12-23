import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Brand, PublicLinks } from "@/components/brand";

export default function LegalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <main className="public-page">
      <Brand />
      <div className="card legal-document">
        <span className="badge">Hiên Cà Phê · Hien Cafe PR</span>
        {children}
        <Link href="/login" className="text-action mt">
          <ArrowLeft size={17} /> Quay lại đăng nhập
        </Link>
      </div>
      <PublicLinks />
    </main>
  );
}
