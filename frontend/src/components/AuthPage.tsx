import { useState } from "react";
import { LogIn, UserPlus } from "lucide-react";
import { api } from "../api";
import type { AuthSession } from "../types";

interface AuthPageProps {
  mode: "login" | "register";
  onSwitchMode: (mode: "login" | "register") => void;
  onAuthenticated: (session: AuthSession) => void;
}

export function AuthPage({ mode, onSwitchMode, onAuthenticated }: AuthPageProps) {
  const [name, setName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [businessPhone, setBusinessPhone] = useState("");
  const [businessAddress, setBusinessAddress] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(ev: React.FormEvent) {
    ev.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      const session =
        mode === "login"
          ? await api.login({ email, password })
          : await api.register({
              name,
              businessName,
              email,
              password,
              businessPhone: businessPhone || undefined,
              businessAddress: businessAddress || undefined
            });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-icon">G</span>
          <div>
            <strong>GearLoop</strong>
            <small>RENTAL OPERATIONS</small>
          </div>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            className={mode === "login" ? "auth-tab active" : "auth-tab"}
            onClick={() => {
              setError("");
              onSwitchMode("login");
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            className={mode === "register" ? "auth-tab active" : "auth-tab"}
            onClick={() => {
              setError("");
              onSwitchMode("register");
            }}
          >
            Create business account
          </button>
        </div>

        <h1>{mode === "login" ? "Welcome back." : "Set up your rental workspace."}</h1>
        <p className="muted">
          {mode === "login"
            ? "Sign in with your GearLoop business credentials."
            : "Register as a business owner to create your isolated GearLoop workspace."}
        </p>

        {error && <div className="error">{error}</div>}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === "register" && (
            <>
              <label>
                <span>Your full name</span>
                <input
                  required
                  minLength={2}
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                <span>Business name</span>
                <input
                  required
                  minLength={2}
                  placeholder="Apex Camera & Lighting Rentals"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                />
              </label>
            </>
          )}

          <label>
            <span>Email address</span>
            <input
              required
              type="email"
              autoComplete="email"
              placeholder="owner@yourbusiness.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          <label>
            <span>Password</span>
            <input
              required
              type="password"
              minLength={mode === "register" ? 8 : 1}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          {mode === "register" && (
            <>
              <label>
                <span>Business phone (optional)</span>
                <input
                  placeholder="+1 555-0100"
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                />
              </label>
              <label>
                <span>Business address (optional)</span>
                <input
                  placeholder="123 Studio Lane, Austin, TX"
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                />
              </label>
            </>
          )}

          <button type="submit" className="primary auth-submit" disabled={submitting}>
            {mode === "login" ? <LogIn size={16} /> : <UserPlus size={16} />}
            {submitting
              ? mode === "login"
                ? "Signing in..."
                : "Creating workspace..."
              : mode === "login"
                ? "Sign in to GearLoop"
                : "Create business account"}
          </button>
        </form>

        <p className="auth-footnote">
          Sessions are stored in an HttpOnly cookie managed by the GearLoop API.
        </p>
      </div>
    </div>
  );
}
