// What somebody is to a home, in the words of every screen and message.
export const capacities = {
	owner: "Owner",
	tenant: "Tenant",
	occupant: "Occupant",
	vacancy: "Vacancy",
	representative: "Representative",
};
export type Capacity = keyof typeof capacities;
