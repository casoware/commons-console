import {eq} from "drizzle-orm"
import {z} from "zod"
import {db} from "../src/db"
import {mailboxes} from "../src/db/schema"
import {configureMail,credentials} from "../src/features/mail/credentials.server"
try{
 let input=""
 for await(const part of process.stdin){
 input+=part
 if(input.length>16384)throw new Error()
 }
 const {address,...settings}=JSON.parse(input)
 const [box]=await db.select({id:mailboxes.id}).from(mailboxes).where(eq(mailboxes.address,z.string().parse(address).trim().toLowerCase()))
 await configureMail(db,credentials.parse({...settings,mailboxId:box?.id}))
 console.info("Mailbox transport configured. Review synchronization in Inbox.")
}catch{
 console.error("Could not configure mailbox. Check the private input file and the mailbox address.")
 process.exitCode=1
}finally{await db.$client.end()}
