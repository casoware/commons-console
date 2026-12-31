import {db} from "../src/db"
import {configureMail,credentials} from "../src/features/mail/credentials.server"
try{
 let input=""
 for await(const part of process.stdin){
 input+=part
 if(input.length>16384)throw new Error()
 }
 await configureMail(db,credentials.parse(JSON.parse(input)))
 console.info("Mailbox transport configured. Review synchronization in Inbox.")
}catch{
 console.error("Could not configure mailbox. Check the private input file and mailbox ID.")
 process.exitCode=1
}finally{await db.$client.end()}
