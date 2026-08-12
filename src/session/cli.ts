import chalk from "chalk";
import { listSessions, loadSession } from "./store.js";

export async function handleSessions(action: string, id?: string) {
  switch (action) {
    case "list": {
      const all = listSessions();
      if (all.length === 0) {
        console.log(chalk.dim("No sessions yet. Run: whale \"your prompt\""));
        return;
      }
      console.log(chalk.bold(`\n${all.length} session(s):\n`));
      for (const m of all) {
        console.log(`  ${chalk.cyan(m.id)}  ${chalk.dim(m.updatedAt)}  ${chalk.white(m.provider + "/" + m.model)}  ${chalk.dim(m.turns + " msgs")}`);
      }
      console.log(chalk.dim("\nResume: whale --resume <id>  or  whale --continue"));
      break;
    }
    case "show": {
      if (!id) {
        console.error("Usage: whale sessions show <id>");
        process.exit(1);
      }
      const msgs = loadSession(id);
      if (msgs.length === 0) {
        console.error(`No session ${id} or empty.`);
        process.exit(1);
      }
      for (const m of msgs) {
        const role = m.role === "user" ? chalk.green.bold("You") : m.role === "assistant" ? chalk.cyan.bold("Whale") : chalk.yellow.bold(m.role);
        const content = (m.content ?? "").slice(0, 2000) || chalk.dim("(no content)");
        if (m.tool_calls) {
          console.log(`\n${role} ${chalk.dim(JSON.stringify(m.tool_calls.map((t) => t.function.name)))}:`);
          console.log(content);
        } else {
          console.log(`\n${role}:`);
          console.log(content);
        }
      }
      break;
    }
    case "clean": {
      console.log(chalk.yellow("Clean not yet implemented — delete ~/.big-whale/sessions/<id> manually for now."));
      break;
    }
    default:
      console.error(`Unknown sessions action: ${action} (list|show|clean)`);
      process.exit(1);
  }
}
