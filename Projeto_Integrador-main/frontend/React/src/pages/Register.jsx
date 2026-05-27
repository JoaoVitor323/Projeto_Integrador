import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { registerUser } from "../services/api";

const authPageClass = "relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-[#5865f2] to-[#3b4cca] p-6 font-['Noto_Sans','Segoe_UI',sans-serif] before:absolute before:-top-[250px] before:-right-[100px] before:h-[500px] before:w-[500px] before:rounded-full before:bg-white/5 after:absolute after:-bottom-[200px] after:-left-[100px] after:h-[400px] after:w-[400px] after:rounded-full after:bg-white/[0.03]";
const authCardClass = "relative z-[1] w-full max-w-[480px] rounded-lg bg-[#36393f] p-6 text-center shadow-[0_8px_32px_rgba(0,0,0,0.4)] sm:p-8";
const inputGroupClass = "relative mb-5 text-left";
const labelClass = "mb-2 block text-xs font-bold uppercase tracking-[0.5px] text-[#b9bbbe]";
const inputClass = "w-full rounded border border-[#202225] bg-[#202225] p-2.5 text-base font-normal text-[#dcddde] outline-none placeholder:text-[#72767d] focus:border-[#5865f2]";
const eyeButtonClass = "absolute right-2.5 top-[38px] flex items-center justify-center rounded p-1 text-[#b9bbbe] transition-colors hover:text-[#dcddde]";
const submitClass = "mt-2 w-full rounded bg-[#5865f2] p-3 text-base font-medium text-white transition-colors hover:bg-[#4752c4] active:bg-[#3c45a5] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-[#5865f2]";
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

const EyeIcon = ({ open }) => open ? (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
) : (
  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
    <line x1="1" y1="1" x2="23" y2="23" />
  </svg>
);

export default function Register() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [hasHearingDisability, setHasHearingDisability] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: "", type: "success" });
  const navigate = useNavigate();

  const showToast = (message, type = "success") => {
    setToast({ visible: true, message, type });
    setTimeout(() => setToast(t => ({ ...t, visible: false })), 3000);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      showToast("As senhas não coincidem", "error");
      return;
    }
    if (hasHearingDisability === "") {
      showToast("Informe se voce possui deficiencia auditiva", "error");
      return;
    }
    setLoading(true);
    try {
      await registerUser(
        name,
        email,
        password,
        confirmPassword,
        hasHearingDisability === "true",
      );
      showToast("Conta criada com sucesso!", "success");
      setTimeout(() => navigate("/login"), 1200);
    } catch (error) {
      console.error(error);
      showToast("Erro ao registrar. Tente novamente.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
   <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#1b1f36] px-6 py-10 font-['Nunito',sans-serif]">
  <Toast
    message={toast.message}
    type={toast.type}
    visible={toast.visible}
  />

  {/* Background Effects */}
  <div className="absolute left-[-120px] top-[-120px] h-[320px] w-[320px] rounded-full bg-[#5865f2]/20 blur-3xl" />
  <div className="absolute bottom-[-120px] right-[-120px] h-[320px] w-[320px] rounded-full bg-[#3d4aa1]/20 blur-3xl" />

  <div className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-[#3f4ea3] bg-[#232946]/90 shadow-[0_0_80px_rgba(0,0,0,0.45)] backdrop-blur-xl">

    {/* Header */}
    <div className="relative border-b border-[#3f4ea3] bg-gradient-to-r from-[#4655b5] to-[#5865f2] px-8 py-8">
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
            Criar Conta
          </h1>

          <p className="mt-1 text-sm text-[#dbe2ff]">
            Sua conexão sem barreiras começa na Hue
          </p>
        </div>
      </div>
    </div>

    {/* Form */}
    <div className="p-8">
      <form onSubmit={handleSubmit} className="space-y-5">

        {/* Nome */}
        <div>
          <label className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]">
            NOME COMPLETO
          </label>

          <input
            type="text"
            placeholder="Digite seu nome completo"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            className="w-full rounded-xl border border-[#4655b5] bg-[#1b1f36] px-4 py-3 text-sm text-white outline-none transition-all placeholder:text-[#7d88c7] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
          />
        </div>

        {/* Email */}
        <div>
          <label className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]">
            E-MAIL
          </label>

          <input
            type="email"
            placeholder="Digite seu email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className="w-full rounded-xl border border-[#4655b5] bg-[#1b1f36] px-4 py-3 text-sm text-white outline-none transition-all placeholder:text-[#7d88c7] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
          />
        </div>

        {/* Senha */}
        <div>
          <label className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]">
            SENHA
          </label>

          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              placeholder="Digite sua senha"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full rounded-xl border border-[#4655b5] bg-[#1b1f36] px-4 py-3 pr-12 text-sm text-white outline-none transition-all placeholder:text-[#7d88c7] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
            />

            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#aab4f8] transition-colors hover:text-white"
            >
              <EyeIcon open={showPassword} />
            </button>
          </div>
        </div>

        {/* Confirmar Senha */}
        <div>
          <label className="mb-2 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]">
            CONFIRMAR SENHA
          </label>

          <div className="relative">
            <input
              type={showConfirm ? "text" : "password"}
              placeholder="Confirme sua senha"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              className="w-full rounded-xl border border-[#4655b5] bg-[#1b1f36] px-4 py-3 pr-12 text-sm text-white outline-none transition-all placeholder:text-[#7d88c7] focus:border-[#7c8cff] focus:ring-4 focus:ring-[#5865f2]/20"
            />

            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#aab4f8] transition-colors hover:text-white"
            >
              <EyeIcon open={showConfirm} />
            </button>
          </div>
        </div>

        {/* Deficiência Auditiva */}
        <div>
          <label className="mb-3 block text-[11px] font-bold tracking-[2px] text-[#9aa8ff]">
            POSSUI DEFICIÊNCIA AUDITIVA?
          </label>

          <div className="rounded-2xl border border-[#4655b5] bg-[#1b1f36] p-4">
            <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm text-white transition-colors hover:bg-[#2b3158]">
              <input
                type="radio"
                name="hasHearingDisability"
                value="false"
                checked={hasHearingDisability === "false"}
                onChange={(e) => setHasHearingDisability(e.target.value)}
                required
                className="accent-[#5865f2]"
              />

              <span>Não</span>
            </label>

            <label className="mt-2 flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm text-white transition-colors hover:bg-[#2b3158]">
              <input
                type="radio"
                name="hasHearingDisability"
                value="true"
                checked={hasHearingDisability === "true"}
                onChange={(e) => setHasHearingDisability(e.target.value)}
                required
                className="accent-[#5865f2]"
              />

              <span>Sim</span>
            </label>
          </div>
        </div>

        {/* Botão */}
        <button
          type="submit"
          disabled={loading}
          className={`w-full rounded-xl py-3 text-sm font-bold text-white transition-all ${
            loading
              ? "cursor-not-allowed bg-[#5865f2]/50"
              : "bg-[#5865f2] hover:scale-[1.01] hover:bg-[#6d78f7] hover:shadow-[0_8px_24px_rgba(88,101,242,0.45)] active:scale-[0.99]"
          }`}
        >
          {loading ? "Criando conta..." : "Continuar"}
        </button>
      </form>

      {/* Footer */}
      <div className="mt-6 border-t border-[#3f4ea3] pt-5 text-center">
        <p className="text-sm text-[#b9c2ff]">
          Já possui conta?{" "}
          <Link
            to="/login"
            className="font-semibold text-[#9aa8ff] hover:text-white"
          >
            Entrar
          </Link>
        </p>
      </div>
    </div>
  </div>
</div>
  );
}
