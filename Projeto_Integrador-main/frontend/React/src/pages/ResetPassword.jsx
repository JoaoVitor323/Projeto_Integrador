import { useState, useEffect, useCallback } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { API_BASE_URL } from "../services/api";

const pageClass = "relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-[#5865f2] to-[#3b4cca] p-6 font-['Noto_Sans','Segoe_UI',sans-serif] before:absolute before:-top-[250px] before:-right-[100px] before:h-[500px] before:w-[500px] before:rounded-full before:bg-white/5 after:absolute after:-bottom-[200px] after:-left-[100px] after:h-[400px] after:w-[400px] after:rounded-full after:bg-white/[0.03]";
const cardClass = "relative z-[1] w-full max-w-[480px] rounded-lg bg-[#35363f] p-6 text-center shadow-[0_8px_32px_rgba(0,0,0,0.4)] sm:p-8";
const labelClass = "mb-2 block text-left text-xs font-bold uppercase tracking-[0.5px] text-[#b9bbbe]";
const inputClass = "w-full rounded border border-[#202225] bg-[#202225] p-2.5 text-base text-[#dcddde] outline-none placeholder:text-[#72767d] focus:border-[#5865f2]";
const eyeButtonClass = "absolute right-2.5 top-[38px] flex items-center justify-center rounded p-1 text-[#b9bbbe] transition-colors hover:text-[#dcddde]";
const submitClass = "mt-2 w-full rounded bg-[#5865f2] p-3 text-base font-medium text-white transition-colors hover:bg-[#4752c4] disabled:cursor-not-allowed disabled:opacity-50";
const linkClass = "font-normal text-[#00aff4] no-underline hover:underline hover:opacity-80";

function Toast({ message, type, visible }) {
  return (
    <div
      className={`fixed left-1/2 top-7 z-[999] flex -translate-x-1/2 items-center gap-2.5 whitespace-nowrap rounded-lg px-6 py-3.5 text-sm font-medium text-white shadow-[0_8px_24px_rgba(0,0,0,0.3)] transition-all duration-300 ${
        visible ? "translate-y-0 opacity-100" : "-translate-y-20 opacity-0"
      } ${type === "success" ? "bg-[#3ba55d]" : "bg-[#ed4245]"}`}
    >
      <span className="text-base font-bold">{type === "success" ? "✓" : "✕"}</span>
      <span>{message}</span>
    </div>
  );
}

const EyeIcon = ({ open }) =>
  open ? (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ) : (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [validating, setValidating] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [toast, setToast] = useState({
    visible: false,
    message: "",
    type: "success",
  });

  const token = searchParams.get("token");
  const email = searchParams.get("email");

  const showToast = useCallback((message, type = "success") => {
    setToast({ visible: true, message, type });
    setTimeout(() => setToast((t) => ({ ...t, visible: false })), 3000);
  }, []);

  const validateToken = useCallback(async () => {
    if (!token || !email) {
      showToast("Link inválido. Solicite um novo.", "error");
      setValidating(false);
      return;
    }

    try {
      const response = await fetch(`${API_BASE_URL}/password/validate-token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ token, email }),
      });

      const data = await response.json();

      if (response.ok && data.valid) {
        setTokenValid(true);
      } else {
        showToast(data.message || "Token inválido ou expirado.", "error");
        setTokenValid(false);
      }
    } catch (error) {
      console.error(error);
      showToast("Erro ao validar token.", "error");
      setTokenValid(false);
    } finally {
      setValidating(false);
    }
  }, [email, showToast, token]);

  useEffect(() => {
    validateToken();
  }, [validateToken]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (password !== confirmPassword) {
      showToast("As senhas não coincidem", "error");
      return;
    }

    if (password.length < 8) {
      showToast("A senha deve ter no mínimo 8 caracteres", "error");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch(`${API_BASE_URL}/password/reset`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          email,
          token,
          password,
          password_confirmation: confirmPassword,
        }),
      });

      const data = await response.json();

      if (response.ok) {
        showToast(data.message || "Senha alterada com sucesso!", "success");
        setTimeout(() => navigate("/login"), 1500);
      } else {
        showToast(data.message || "Erro ao resetar senha. Tente novamente.", "error");
      }
    } catch (error) {
      console.error(error);
      showToast("Erro de conexão. Verifique sua internet.", "error");
    } finally {
      setLoading(false);
    }
  };

  if (validating) {
    return (
      <div className={pageClass}>
        <div className={cardClass}>
          <div className="mb-4 text-4xl">⏳</div>
          <p className="text-sm text-[#b9bbbe] sm:text-base">Validando link...</p>
        </div>
      </div>
    );
  }

  if (!tokenValid) {
    return (
      <div className={pageClass}>
        <Toast message={toast.message} type={toast.type} visible={toast.visible} />
        <div className={cardClass}>
          <div className="mb-4 text-4xl">❌</div>
          <h2 className="mb-2 text-2xl font-semibold text-white">Link Inválido</h2>
          <p className="mb-5 text-sm text-[#b9bbbe] sm:text-base">
            Este link de recuperação é inválido ou expirou. Por favor, solicite um novo link.
          </p>
          <Link to="/forgot-password" className="inline-flex rounded bg-[#5865f2] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#4752c4]">
            Solicitar novo link
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#1b1f36] px-6 py-10 font-['Nunito',sans-serif]">
  <Toast
    message={toast.message}
    type={toast.type}
    visible={toast.visible}
  />

  <div className="absolute left-[-120px] top-[-120px] h-[320px] w-[320px] rounded-full bg-[#5865f2]/20 blur-3xl" />
  <div className="absolute bottom-[-120px] right-[-120px] h-[320px] w-[320px] rounded-full bg-[#5865f2]/10 blur-3xl" />

  <div className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-[#3d4aa1] bg-[#232946]/95 shadow-[0_0_80px_rgba(0,0,0,0.45)] backdrop-blur-xl">

    <div className="relative border-b border-[#3d4aa1] bg-gradient-to-r from-[#5865f2] to-[#4655b5] px-8 py-8">
      <div className="absolute inset-0 bg-black/10" />

      <div className="relative flex items-center gap-4">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10 backdrop-blur">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="34"
            height="34"
            fill="currentColor"
            viewBox="0 0 16 16"
            className="text-white"
          >
            <path d="M11 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0" />
            <path
              fillRule="evenodd"
              d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8m8-7a7 7 0 0 0-5.468 11.37C3.242 11.226 4.805 10 8 10s4.757 1.225 5.468 2.37A7 7 0 0 0 8 1"
            />
          </svg>
        </div>

        <div>
          <h1 className="text-3xl font-black tracking-tight text-white">
            HueTech
          </h1>

          <p className="mt-1 text-sm text-[#d7deff]">
            Redefina sua senha com segurança.
          </p>
        </div>
      </div>
    </div>

    <div className="p-8">
      <h2 className="mb-2 text-2xl font-semibold text-white">
        Redefinir senha
      </h2>

      <p className="mb-6 text-sm text-[#b9c3ff] sm:text-base">
        Digite sua nova senha abaixo.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="relative mb-5 text-left">
          <label
            className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]"
            htmlFor="password"
          >
            NOVA SENHA
          </label>

          <input
            className="w-full rounded-xl border border-[#4a5bbc] bg-[#1b1f36] px-4 py-3 pr-11 text-sm text-white outline-none transition-all placeholder:text-[#7f8ad1] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
            id="password"
            type={showPassword ? "text" : "password"}
            placeholder="Digite sua nova senha"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />

          <button
            type="button"
            className="absolute right-3 top-[38px] text-[#9aa8ff] transition-colors hover:text-white"
            onClick={() => setShowPassword((v) => !v)}
          >
            <EyeIcon open={showPassword} />
          </button>
        </div>

        <div className="relative mb-5 text-left">
          <label
            className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]"
            htmlFor="confirmPassword"
          >
            CONFIRMAR SENHA
          </label>

          <input
            className="w-full rounded-xl border border-[#4a5bbc] bg-[#1b1f36] px-4 py-3 pr-11 text-sm text-white outline-none transition-all placeholder:text-[#7f8ad1] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
            id="confirmPassword"
            type={showConfirm ? "text" : "password"}
            placeholder="Confirme sua nova senha"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            minLength={8}
          />

          <button
            type="button"
            className="absolute right-3 top-[38px] text-[#9aa8ff] transition-colors hover:text-white"
            onClick={() => setShowConfirm((v) => !v)}
          >
            <EyeIcon open={showConfirm} />
          </button>
        </div>

        <button
          className={`w-full rounded-xl py-3 text-sm font-bold text-white transition-all ${
            loading
              ? "cursor-not-allowed bg-[#5865f2]/50"
              : "bg-[#5865f2] hover:scale-[1.01] hover:bg-[#6d78f7] active:scale-[0.99] hover:shadow-[0_8px_24px_rgba(88,101,242,0.4)]"
          }`}
          type="submit"
          disabled={loading}
        >
          {loading ? "Salvando..." : "Redefinir senha"}
        </button>
      </form>

      <div className="mt-6 border-t border-[#31385f] pt-5 text-center">
        <p className="text-sm text-[#b9c3ff]">
          <Link
            className="font-semibold text-[#9aa8ff] transition-colors hover:text-white"
            to="/login"
          >
            Voltar para o login
          </Link>
        </p>
      </div>
    </div>
  </div>
</div>
  );
}
