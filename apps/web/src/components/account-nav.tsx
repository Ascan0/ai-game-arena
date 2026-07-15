"use client";

import { UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

export function AccountNav() {
  const [label, setLabel] = useState("账号");

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (active && data.user?.kind === "account") setLabel(data.user.displayName);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <Link href="/account" className="account-nav-link"><UserRound size={16} /><span>{label}</span></Link>;
}
