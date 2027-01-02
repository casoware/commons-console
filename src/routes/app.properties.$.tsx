import { createFileRoute } from "@tanstack/react-router";
import { recordRoute } from "#/features/references/record";

export const Route = createFileRoute("/app/properties/$")(
	recordRoute("/app/properties"),
);
