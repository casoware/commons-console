import { fileDelivery } from "@formless63/file-delivery";
import { createFileRoute } from "@tanstack/react-router";
import { transferRequestContext } from "../../features/import-export/request.server";
import {
	TransferError,
	transferErrorStatus,
} from "../../integrations/import-export/validation";
import { applicationTransfers } from "../../lib/import-export.server";

export const Route = createFileRoute("/api/transfers-download")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const headers = { "Cache-Control": "private, no-store" };
				try {
					const ctx = await transferRequestContext(request.headers);
					const id = new URL(request.url).searchParams.get("id");
					if (!id) throw new TransferError("invalid-input");
					const bytes = await applicationTransfers.getExportDownload(
						ctx,
						id,
						request.signal,
					);
					const delivery = fileDelivery({
						filename: "export.csv",
						contentType: "text/csv",
						download: true,
					});
					return new Response(bytes, {
						headers: {
							...headers,
							...delivery.headers,
							"Content-Length": String(bytes.length),
						},
					});
				} catch (e) {
					const error =
						e instanceof TransferError ? e : new TransferError("unknown");
					return Response.json(
						{ ok: false, error: error.toJSON() },
						{ status: transferErrorStatus[error.code], headers },
					);
				}
			},
		},
	},
});
