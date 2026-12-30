import { SignInResponseSchema, UserSchema, type CoreXUser } from "../contracts/auth";
import { http } from "./http";

export const authApi = {
  async signIn(email: string, password: string, rememberMe?: boolean) {
    const response = await http.post("/api/auth/signin", {
      email,
      password,
      ...(typeof rememberMe === "boolean" ? { rememberMe } : {}),
    });
    return SignInResponseSchema.parse(response.data).payload;
  },
  async signUp(name: string, email: string, password: string) {
    const response = await http.post("/api/auth/signup", { name, email, password });
    return SignInResponseSchema.parse(response.data).payload;
  },
  async me(): Promise<CoreXUser> {
    const response = await http.get("/api/auth/me");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The session could not be verified.");
    return UserSchema.parse(body.payload);
  },
  async signOut() {
    await http.post("/api/auth/signout");
  },
};
