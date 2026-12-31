import { createPrivateFiles } from "../../lib/private-files.server";

export function createTransferStorage(root?: string) {
	return createPrivateFiles(["transfer-sources", "transfer-exports"], root);
}
