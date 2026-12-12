import { APP_VERSION } from "./app-version";

export type ErrorCode =
  | "HS-100"
  | "HS-101"
  | "HS-102"
  | "HS-103"
  | "HS-104"
  | "HS-105"
  | "HS-106"
  | "HS-107"
  | "HS-108"
  | "HS-199";

export type ErrorLanguage = "es" | "en";

export type ErrorDiagnostic = {
  code: ErrorCode;
  title: string;
  hint: string;
  technical: string;
  retryMode: "retry" | "reload";
  supabaseHost: string;
};

type ExtractedError = {
  name: string;
  message: string;
  code?: string;
  status?: number;
  details?: string;
  hint?: string;
};

const MESSAGES: Record<
  ErrorCode,
  {
    retryMode: "retry" | "reload";
    es: { title: string; hint: string };
    en: { title: string; hint: string };
  }
> = {
  "HS-100": {
    retryMode: "retry",
    es: {
      title: "Sin conexión",
      hint: "El dispositivo no tiene conexión a Internet o la red no responde. Comprueba el Wi-Fi o los datos móviles y vuelve a intentarlo.",
    },
    en: {
      title: "No connection",
      hint: "The device is offline or the network is not responding. Check Wi-Fi or mobile data and try again.",
    },
  },
  "HS-101": {
    retryMode: "reload",
    es: {
      title: "Carga incompleta",
      hint: "No se pudo cargar una parte de la aplicación. Suele ocurrir tras una actualización o con una copia antigua en caché. La página se recargará completa.",
    },
    en: {
      title: "Incomplete load",
      hint: "Part of the application could not be loaded. This usually happens after an update or with an old cached copy. The page will reload completely.",
    },
  },
  "HS-102": {
    retryMode: "retry",
    es: {
      title: "Sesión no válida",
      hint: "Tu sesión ha caducado o no se pudo validar. Vuelve a iniciar sesión para continuar.",
    },
    en: {
      title: "Invalid session",
      hint: "Your session has expired or could not be validated. Sign in again to continue.",
    },
  },
  "HS-103": {
    retryMode: "retry",
    es: {
      title: "Acceso a datos denegado",
      hint: "La base de datos rechazó la consulta. Puede ser un problema de permisos o RLS, o que la aplicación esté usando un proyecto de Supabase distinto al de HomeSync.",
    },
    en: {
      title: "Data access denied",
      hint: "The database rejected the query. It may be a permissions or RLS issue, or the app may be using a different Supabase project than HomeSync.",
    },
  },
  "HS-104": {
    retryMode: "retry",
    es: {
      title: "Servicio no disponible",
      hint: "No se pudo conectar con la base de datos o el servicio tardó demasiado. Espera unos minutos y vuelve a intentarlo.",
    },
    en: {
      title: "Service unavailable",
      hint: "Could not connect to the database or the service took too long. Wait a few minutes and try again.",
    },
  },
  "HS-105": {
    retryMode: "reload",
    es: {
      title: "Configuración incorrecta",
      hint: "Falta una variable de entorno o la aplicación apunta a una URL, clave o proyecto no válido. Revisa la configuración del despliegue.",
    },
    en: {
      title: "Invalid configuration",
      hint: "An environment variable is missing, or the app points to an invalid URL, key or project. Check the deployment configuration.",
    },
  },
  "HS-106": {
    retryMode: "retry",
    es: {
      title: "Error del servidor",
      hint: "El servidor devolvió un error. Vuelve a intentarlo; si persiste, revisa los logs del despliegue.",
    },
    en: {
      title: "Server error",
      hint: "The server returned an error. Try again; if it persists, check the deployment logs.",
    },
  },
  "HS-107": {
    retryMode: "retry",
    es: {
      title: "Demasiadas peticiones",
      hint: "Se han hecho demasiadas peticiones seguidas. Espera un minuto y vuelve a intentarlo.",
    },
    en: {
      title: "Too many requests",
      hint: "Too many requests were made in a short time. Wait a minute and try again.",
    },
  },
  "HS-108": {
    retryMode: "retry",
    es: {
      title: "Datos no encontrados",
      hint: "La consulta no devolvió el registro que la aplicación esperaba. Puede que falte un dato del hogar o del perfil.",
    },
    en: {
      title: "Data not found",
      hint: "The query did not return the record the app expected. A household or profile record may be missing.",
    },
  },
  "HS-199": {
    retryMode: "retry",
    es: {
      title: "Error inesperado",
      hint: "No se pudo identificar la causa. Copia el informe y revísalo para localizar el origen.",
    },
    en: {
      title: "Unexpected error",
      hint: "The cause could not be identified. Copy the report and review it to find the source.",
    },
  },
};

export function getErrorCodeReference(language: ErrorLanguage = "es") {
  return (Object.keys(MESSAGES) as ErrorCode[]).map((code) => ({
    code,
    title: MESSAGES[code][language].title,
    hint: MESSAGES[code][language].hint,
  }));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function extractError(error: unknown): ExtractedError {
  if (error instanceof Error) {
    const record = asRecord(error);
    const cause = record?.cause;

    return {
      name: error.name || "Error",
      message: error.message || String(error),
      code: typeof record?.code === "string" ? record.code : undefined,
      status: typeof record?.status === "number" ? record.status : undefined,
      details: typeof record?.details === "string" ? record.details : undefined,
      hint: typeof record?.hint === "string" ? record.hint : undefined,
      ...(cause instanceof Error ? { message: `${error.message} (${cause.message})` } : {}),
    };
  }

  if (typeof error === "string") {
    return { name: "Error", message: error };
  }

  const record = asRecord(error);

  if (record) {
    const message =
      (typeof record.message === "string" && record.message) ||
      (typeof record.error_description === "string" && record.error_description) ||
      (typeof record.error === "string" && record.error) ||
      safeStringify(record);

    return {
      name: typeof record.name === "string" ? record.name : "Error",
      message,
      code: typeof record.code === "string" ? record.code : undefined,
      status: typeof record.status === "number" ? record.status : undefined,
      details: typeof record.details === "string" ? record.details : undefined,
      hint: typeof record.hint === "string" ? record.hint : undefined,
    };
  }

  return { name: "Error", message: String(error) };
}

function readSupabaseHost(): string {
  const value =
    import.meta.env.VITE_SUPABASE_URL ||
    (typeof process !== "undefined"
      ? process.env?.VITE_SUPABASE_URL || process.env?.SUPABASE_URL
      : undefined);

  if (!value) return "no configurado";

  try {
    return new URL(value).host;
  } catch {
    return "URL no válida";
  }
}

function isOffline(online: boolean | undefined): boolean {
  if (typeof online === "boolean") return !online;
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function redact(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[token]")
    .replace(/(apikey|api_key|authorization|password|secret|token)=([^&\s]+)/gi, "$1=[oculto]")
    .slice(0, 800);
}

export function diagnoseError(
  error: unknown,
  language: ErrorLanguage = "es",
  online?: boolean,
): ErrorDiagnostic {
  const extracted = extractError(error);
  const text = [
    extracted.name,
    extracted.message,
    extracted.code,
    extracted.details,
    extracted.hint,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  const code: ErrorCode = isOffline(online)
    ? "HS-100"
    : /failed to fetch dynamically imported module|importing a module script failed|chunkloaderror|loading chunk [\w-]+ failed|error loading dynamically imported module|dynamically imported module/.test(
          text,
        )
      ? "HS-101"
      : /missing supabase environment|supabaseurl is required|supabase url is required|invalid supabase|invalid url|no api key|invalid api key|invalid apikey|publishable key|anon key/.test(
            text,
          )
        ? "HS-105"
        : /42501|permission denied|row-level security|row level security|violates row-level security|\brls\b/.test(
              text,
            )
          ? "HS-103"
          : /pgrst205|42p01|relation .* does not exist|could not find the table|schema cache|column .* does not exist/.test(
                text,
              )
            ? "HS-105"
            : /jwt|session|refresh token|authsession|invalid claim|token has expired|not authenticated/.test(
                  text,
                )
              ? "HS-102"
              : /pgrst116|json object requested, multiple \(or no\) rows returned|no rows returned/.test(
                    text,
                  )
                ? "HS-108"
                : /429|too many requests|rate limit|rate_limit/.test(text) ||
                    extracted.status === 429
                  ? "HS-107"
                  : /internal server error|bad gateway|service unavailable|gateway timeout|cloudflare error 5\d\d/.test(
                        text,
                      ) || (extracted.status ?? 0) >= 500
                    ? "HS-106"
                    : /failed to fetch|networkerror|network request failed|fetch failed|timeout|timed out|econn|etimedout|enetunreach|eai_again/.test(
                          text,
                        )
                      ? "HS-104"
                      : "HS-199";

  const copy = MESSAGES[code][language];
  const technical = [
    `${extracted.name}: ${redact(extracted.message)}`,
    extracted.code ? `code=${extracted.code}` : "",
    extracted.status ? `status=${extracted.status}` : "",
    extracted.details ? `details=${redact(extracted.details)}` : "",
    extracted.hint ? `hint=${redact(extracted.hint)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return {
    code,
    title: copy.title,
    hint: copy.hint,
    technical,
    retryMode: MESSAGES[code].retryMode,
    supabaseHost: readSupabaseHost(),
  };
}

export function buildErrorReport(
  diagnostic: ErrorDiagnostic,
  error: unknown,
  language: ErrorLanguage = "es",
): string {
  const extracted = extractError(error);
  const route =
    typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : "SSR";
  const online =
    typeof navigator !== "undefined" ? (navigator.onLine ? "sí" : "no") : "desconocido";
  const labels =
    language === "en"
      ? {
          version: "Version",
          code: "Code",
          title: "Title",
          route: "Route",
          date: "Date",
          online: "Online",
          supabase: "Supabase",
          error: "Error",
        }
      : {
          version: "Versión",
          code: "Código",
          title: "Título",
          route: "Ruta",
          date: "Fecha",
          online: "Conexión",
          supabase: "Supabase",
          error: "Error",
        };

  return [
    `HomeSync ${APP_VERSION}`,
    `${labels.code}: ${diagnostic.code}`,
    `${labels.title}: ${diagnostic.title}`,
    `${labels.route}: ${route}`,
    `${labels.date}: ${new Date().toISOString()}`,
    `${labels.online}: ${online}`,
    `${labels.supabase}: ${diagnostic.supabaseHost}`,
    `${labels.error}: ${extracted.name}: ${redact(extracted.message)}`,
    extracted.code ? `PostgREST code: ${extracted.code}` : "",
    extracted.status ? `HTTP status: ${extracted.status}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
