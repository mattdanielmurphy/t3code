import { createFileRoute } from "@tanstack/react-router";

import { DesignsPage } from "../components/designs/DesignsPage";

export const Route = createFileRoute("/_chat/design")({ component: DesignsPage });
