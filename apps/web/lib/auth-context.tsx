"use client";

import { markOwnerDeviceOnLogin } from "@/lib/visits";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { apiFetch, ApiError, clearPageCache, setLiveToken, setSessionRenewer } from "./api-client";
import type { AuthResponse, MeResponse, Membership, User } from "./types";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthContextValue = {
  status: AuthStatus;
  user: User | null;
  organizations: Membership[];
  accessToken: string | null;
  currentOrganizationId: string | null;
  setCurrentOrganizationId: (id: string) => void;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  register: (
    organizationName: string,
    fullName: string,
    email: string,
    password: string
  ) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const REFRESH_STORAGE_KEY = "studio_refresh_token";
const REFRESH_INTERVAL_MS = 10 * 60 * 1000;

function readStoredRefreshToken(): string | null {
  try {
    return window.localStorage.getItem(REFRESH_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredRefreshToken(token: string | null): void {
  try {
    if (token) window.localStorage.setItem(REFRESH_STORAGE_KEY, token);
    else window.localStorage.removeItem(REFRESH_STORAGE_KEY);
  } catch {
    // storage unavailable (private mode etc.) - cookie-only session
  }
}

// Sessão pronta guardada no aparelho (acesso de 15 min + usuário e lojas):
// ao abrir o gestor de novo, entra na hora e confere tudo em segundo plano,
// em vez de esperar 2 idas ao servidor antes de mostrar qualquer tela.
const BOOT_KEY = "studio_boot";
type Boot = { token: string; exp: number; user: User; organizations: Membership[] };

function tokenExp(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

function bootStore(): Storage | null {
  try {
    // "Manter conectado" (há refresh guardado) → fica no aparelho; senão só nesta aba.
    return readStoredRefreshToken() ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function readBoot(): Boot | null {
  try {
    const raw = window.localStorage.getItem(BOOT_KEY) ?? window.sessionStorage.getItem(BOOT_KEY);
    return raw ? (JSON.parse(raw) as Boot) : null;
  } catch {
    return null;
  }
}

function writeBoot(boot: Boot | null): void {
  try {
    window.localStorage.removeItem(BOOT_KEY);
    window.sessionStorage.removeItem(BOOT_KEY);
    if (boot) bootStore()?.setItem(BOOT_KEY, JSON.stringify(boot));
  } catch {
    // sem armazenamento: segue sem atalho
  }
}

// Refresh tokens rotate on use, so two concurrent refreshes with the same
// token would make the second fail and log the user out; share one call.
let refreshInFlight: Promise<AuthResponse> | null = null;

function refreshSession(): Promise<AuthResponse> {
  if (!refreshInFlight) {
    const stored = readStoredRefreshToken();
    refreshInFlight = apiFetch<AuthResponse>("/api/v1/auth/refresh", {
      method: "POST",
      body: JSON.stringify({ refresh_token: stored }),
    })
      .then((tokens) => {
        if (stored && tokens.refresh_token) writeStoredRefreshToken(tokens.refresh_token);
        return tokens;
      })
      .catch((err) => {
        if (stored && err instanceof ApiError && err.status === 401) writeStoredRefreshToken(null);
        throw err;
      })
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function rememberToken(token: string) {
  const boot = readBoot();
  if (boot) writeBoot({ ...boot, token, exp: tokenExp(token) });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [organizations, setOrganizations] = useState<Membership[]>([]);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [currentOrganizationId, setCurrentOrganizationId] = useState<string | null>(null);
  const pathname = usePathname();
  // The public storefront needs no session - skip the refresh round-trip there.
  const isPublicPage =
    pathname === "/" ||
    pathname === "/loja" ||
    pathname?.startsWith("/loja/") === true ||
    ["/cadastro", "/fidelidade", "/compra", "/pedido", "/entregador"].some(
      (p) => pathname === p || pathname?.startsWith(`${p}/`) === true
    );

  const loadMe = useCallback(async (token: string) => {
    const me = await apiFetch<MeResponse>("/api/v1/users/me", { accessToken: token });
    setUser(me.user);
    setOrganizations(me.organizations);
    setCurrentOrganizationId((prev) => prev ?? me.organizations[0]?.organization.id ?? null);
    writeBoot({ token, exp: tokenExp(token), user: me.user, organizations: me.organizations });
  }, []);

  useEffect(() => {
    if (isPublicPage) return;
    const boot = readBoot();
    const signedIn = (token: string) => {
      setAccessToken(token);
      markOwnerDeviceOnLogin();
      setStatus("authenticated");
    };
    if (boot) {
      // Mostra o gestor já com o usuário e a loja guardados (lidos do aparelho,
      // só existem no navegador — por isso aqui e não no estado inicial).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUser(boot.user);
      setOrganizations(boot.organizations);
      setCurrentOrganizationId((prev) => prev ?? boot.organizations[0]?.organization.id ?? null);
    }
    (async () => {
      try {
        if (boot && boot.exp - Date.now() > 60_000) {
          // Acesso ainda vale: entra na hora; confere usuário/lojas por trás.
          signedIn(boot.token);
          loadMe(boot.token).catch(() => undefined);
          return;
        }
        const tokens = await refreshSession();
        if (boot) {
          signedIn(tokens.access_token);
          loadMe(tokens.access_token).catch(() => undefined);
        } else {
          await loadMe(tokens.access_token);
          signedIn(tokens.access_token);
        }
      } catch {
        writeBoot(null);
        setStatus("unauthenticated");
      }
    })();
  }, [loadMe, isPublicPage]);

  useEffect(() => {
    if (status !== "authenticated") return;
    // Renovação sob demanda (quando uma chamada volta 401).
    setSessionRenewer(() =>
      refreshSession()
        .then((tokens) => {
          setLiveToken(tokens.access_token);
          rememberToken(tokens.access_token);
          return tokens.access_token;
        })
        .catch((err) => {
          // Sessão encerrada de verdade (saiu em outro aparelho, senha trocada…): volta ao login.
          if (err instanceof ApiError && err.status === 401) {
            writeBoot(null);
            setStatus("unauthenticated");
          }
          return null;
        })
    );
    const intervalId = setInterval(() => {
      refreshSession()
        .then((tokens) => {
          setLiveToken(tokens.access_token);
          rememberToken(tokens.access_token);
        })
        .catch(() => undefined);
    }, REFRESH_INTERVAL_MS);
    // Em segundo plano o celular pausa o timer acima e o acesso (15 min)
    // pode vencer; ao voltar para o app, renova na hora.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      refreshSession()
        .then((tokens) => {
          setLiveToken(tokens.access_token);
          rememberToken(tokens.access_token);
        })
        .catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisible);
      setSessionRenewer(null);
    };
  }, [status]);

  // O token das páginas só muda ao entrar/sair; as renovações vão direto
  // para o api-client (setLiveToken) e não recarregam as telas.
  useEffect(() => {
    setLiveToken(accessToken);
  }, [accessToken]);

  const login = useCallback(
    async (email: string, password: string, rememberMe = false) => {
      const tokens = await apiFetch<AuthResponse>("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, remember_me: rememberMe }),
      });
      writeStoredRefreshToken(rememberMe ? (tokens.refresh_token ?? null) : null);
      setAccessToken(tokens.access_token);
      await loadMe(tokens.access_token);
      { markOwnerDeviceOnLogin(); setStatus("authenticated"); }
    },
    [loadMe]
  );

  const register = useCallback(
    async (organizationName: string, fullName: string, email: string, password: string) => {
      const tokens = await apiFetch<AuthResponse>("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({
          organization_name: organizationName,
          full_name: fullName || null,
          email,
          password,
        }),
      });
      setAccessToken(tokens.access_token);
      await loadMe(tokens.access_token);
      { markOwnerDeviceOnLogin(); setStatus("authenticated"); }
    },
    [loadMe]
  );

  const logout = useCallback(async () => {
    await apiFetch("/api/v1/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refresh_token: readStoredRefreshToken() }),
    }).catch(() => undefined);
    writeStoredRefreshToken(null);
    writeBoot(null);
    clearPageCache();
    setAccessToken(null);
    setUser(null);
    setOrganizations([]);
    setCurrentOrganizationId(null);
    setStatus("unauthenticated");
  }, []);

  return (
    <AuthContext.Provider
      value={{
        status: isPublicPage ? "unauthenticated" : status,
        user,
        organizations,
        accessToken,
        currentOrganizationId,
        setCurrentOrganizationId,
        login,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
