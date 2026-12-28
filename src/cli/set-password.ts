/**
 * Gives a person a password: `npx @marianmeres/idgate set-password <email|id> --config <dir>`.
 *
 * It finds the person in `people.csv`, puts the hash into their row of `passwords.csv`, and
 * prints the password, which is not seen again. With `--stdin` the password is the one that it
 * reads from the standard input, and is not printed.
 *
 * Nothing is written unless the person is known and every row of both files can be read: of
 * two rows with one id, the wrong one may be the one that counts.
 *
 * @module
 */

import { parseArgs } from "node:util";
import { normalizeEmail } from "../identity.ts";
import { hashPassword, newPassword } from "../passwords.ts";
import { setPasswordHash } from "../passwords-edit.ts";
import { readPeopleFile } from "../people-file.ts";
import { readChosenPassword } from "./chosen-password.ts";

const USAGE = `set-password takes the email address or the id of one person, --config with the
configuration directory, and --stdin when the password is one that somebody chose.
A password is never an argument.
`;

interface SetPasswordArgs {
	who: string;
	configDir: string;
	isChosen: boolean;
}

/** Runs the command and resolves to its exit code. */
export async function runSetPassword(args: string[]): Promise<number> {
	const parsed = parse(args);
	if (parsed === null) {
		process.stderr.write(USAGE);
		return 1;
	}
	const { who, configDir, isChosen } = parsed;

	const { file, people, problem, isWhole } = await readPeopleFile(configDir);
	if (!isWhole) return refuse(`People file ${file}${problem}`);
	const isAddress = who.includes("@");
	const email = normalizeEmail(who);
	const person = people.find((one) =>
		isAddress ? one.email === email : one.id === who,
	);
	if (person === undefined) {
		return refuse(
			`People file ${file} has nobody with this ${isAddress ? "address" : "id"}`,
		);
	}

	const password = isChosen ? await readChosenPassword() : newPassword();
	if (password === null) return 1;
	const hash = await hashPassword(password);
	let edit: Awaited<ReturnType<typeof setPasswordHash>>;
	try {
		edit = await setPasswordHash(configDir, person.id, hash);
	} catch (err) {
		return refuse(err instanceof Error ? err.message : String(err));
	}

	const whose = `${person.name} (${person.id}, ${person.email})`;
	process.stderr.write(
		edit === "replaced"
			? `${whose} has a new password, and the old one is refused from now on.\n`
			: `${whose} has a password now.\n`,
	);
	if (edit === "created") {
		process.stderr.write(
			"passwords.csv is new, and only its owner can read it (mode 600).\nThe user that idgate runs as has to be able to.\n",
		);
	}
	// After the file has it, so that nobody is handed a password that does not work.
	if (!isChosen) process.stdout.write(`password: ${password}\n`);
	return 0;
}

/** `null` when they are not what the command takes. Which one it is may be a password. */
function parse(args: string[]): SetPasswordArgs | null {
	try {
		const { values, positionals } = parseArgs({
			args,
			allowPositionals: true,
			options: { config: { type: "string" }, stdin: { type: "boolean" } },
		});
		const [who, ...more] = positionals;
		if (!who || more.length > 0 || !values.config) return null;
		return { who, configDir: values.config, isChosen: values.stdin ?? false };
	} catch {
		return null;
	}
}

function refuse(reason: string): number {
	process.stderr.write(`${reason}. Nothing was written.\n`);
	return 1;
}
