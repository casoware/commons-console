import { createCsrfMiddleware, createStart } from "@tanstack/react-start";
import {
	functionMiddleware,
	pageMiddleware,
} from "./features/protection/middleware";
import { observabilityMiddleware } from "./integrations/observability/middleware";

export const startInstance = createStart(() => ({
	requestMiddleware: [
		observabilityMiddleware(["/", "/login", "/app", "/api/health"]),
		pageMiddleware,
		createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" }),
	],
	functionMiddleware: [functionMiddleware],
}));
