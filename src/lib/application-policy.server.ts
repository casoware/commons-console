import {
	type AuthorizationContext,
	defineAuthorization,
} from "#/integrations/authorization/authorization.server";
export function personalPolicyContext(userId: string): AuthorizationContext {
	return Object.freeze({
		userId,
		scope: Object.freeze({ kind: "user", id: userId }),
	});
}
export const applicationPolicy = defineAuthorization(
	{
		actions: [
			{
				id: "projects.read",
				resource: (context, resource) =>
					context.scope.kind === "user" &&
					context.scope.id === context.userId &&
					(resource as { ownerId?: string } | undefined)?.ownerId ===
						context.userId,
			},
			{
				id: "projects.create",
				resource: (context, resource) =>
					context.scope.kind === "user" &&
					context.scope.id === context.userId &&
					(resource as { ownerId?: string } | undefined)?.ownerId ===
						context.userId,
			},
			{
				id: "projects.update",
				resource: (context, resource) =>
					context.scope.kind === "user" &&
					context.scope.id === context.userId &&
					(resource as { ownerId?: string } | undefined)?.ownerId ===
						context.userId,
			},
			{
				id: "projects.delete",
				resource: (context, resource) =>
					context.scope.kind === "user" &&
					context.scope.id === context.userId &&
					(resource as { ownerId?: string } | undefined)?.ownerId ===
						context.userId,
			},
		],
		roles: [
			{
				id: "personal-owner",
				actions: [
					"projects.read",
					"projects.create",
					"projects.update",
					"projects.delete",
				],
			},
		],
	},
	{
		mappedRoles(context) {
			return context.scope.kind === "user" &&
				context.scope.id === context.userId
				? ["personal-owner"]
				: [];
		},
	},
);
