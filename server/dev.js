import 'dotenv/config';
import app from './app.js';
import {connectToDatabase} from './database.js';
await connectToDatabase();
const port=Number(process.env.PORT)||4000;
app.listen(port,()=>console.log(`SOLVER API listening on ${port}`));
