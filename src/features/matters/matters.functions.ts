import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { choiceQuery, command, query } from "./input";

const server = async () => ({
	...(await import("./request.server")),
	...(await import("./matters.server")),
});
export const loadMatters = createServerFn({ method: "POST" })
	.validator(query)
	.handler(async ({ data }) => {
		const { request, listMatters, db } = await server();
		return request((a) => listMatters(db, a, data));
	});
export const loadMatter = createServerFn({ method: "POST" })
	.validator(z.uuid())
	.handler(async ({ data }) => {
		const { request, readMatter, db } = await server();
		return request((a) => readMatter(db, a, data));
	});
export const findSubjects = createServerFn({ method: "POST" })
	.validator(choiceQuery)
	.handler(async ({ data }) => {
		const { request, findSubjects, db } = await server();
		return request((a) => findSubjects(db, a, data));
	});
export const saveMatter = createServerFn({ method: "POST" })
	.validator(command)
	.handler(async ({ data }) => {
		const { save, changeMatter, db } = await server();
		return save((a) => changeMatter(db, a, data));
	});
