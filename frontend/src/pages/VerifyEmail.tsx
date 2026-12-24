import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../AuthContext";

export default function VerifyEmail() {
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    // The code form is part of the sign-up page, which finds an unfinished sign-up by itself.
    if (user?.emailVerifiedAt) {
      navigate("/dashboard", { replace: true });
    } else {
      navigate("/register", { replace: true });
    }
  }, [navigate, user?.emailVerifiedAt]);

  return null;
}
