import { Body, Controller, Get, Headers, Param, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import { IsString, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { SessionGuard } from "../auth/session.guard";
import type { AuthenticatedUser } from "../auth/auth.types";
import { CreateOrderDto } from "../orders/orders.dto";
import { PaymentsService } from "./payments.service";

class CancelSafepayOrderDto {
  @IsString()
  @MinLength(5)
  @MaxLength(40)
  orderNumber!: string;
}

@Controller("payments")
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post("safepay/checkout")
  @UseGuards(SessionGuard, RolesGuard)
  @Roles("CUSTOMER" as never)
  createSafepayCheckout(@Req() request: Request, @Body() input: CreateOrderDto) {
    if (!request.user) throw new UnauthorizedException();
    return this.payments.createSafepayCheckout(request.user as AuthenticatedUser, input);
  }

  @Post("safepay/cancel")
  @UseGuards(SessionGuard, RolesGuard)
  @Roles("CUSTOMER" as never)
  cancelSafepayOrder(@Req() request: Request, @Body() input: CancelSafepayOrderDto) {
    if (!request.user) throw new UnauthorizedException();
    return this.payments.cancelSafepayOrder(request.user as AuthenticatedUser, input.orderNumber);
  }

  @Get("safepay/status/:identifier")
  @UseGuards(SessionGuard, RolesGuard)
  @Roles("CUSTOMER" as never)
  getSafepayStatus(@Req() request: Request, @Param("identifier") identifier: string) {
    if (!request.user) throw new UnauthorizedException();
    return this.payments.getSafepayOrderStatus(request.user as AuthenticatedUser, identifier);
  }

  @Post("safepay/webhook")
  safepayWebhook(@Headers("x-sfpy-signature") signature: string | undefined, @Req() request: Request & { rawBody?: Buffer }) {
    return this.payments.handleSafepayWebhook(signature, request.rawBody ?? Buffer.from(""));
  }
}
