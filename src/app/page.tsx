import type { Metadata } from "next";
import Ride from "@/ride/Ride";

export const metadata: Metadata = {
  title: "Vaibhav Kanpariya | An endless ride through my work",
  description:
    "Full stack engineer building agentic systems. Ride a road that never ends: one lap is one day, and every stretch is a chapter of my work.",
};

export default function Home() {
  return <Ride />;
}
