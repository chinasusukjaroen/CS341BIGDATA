import { Router } from 'express';
import * as controller from '../controllers/analytics.controller.js';

export const analyticsRouter = Router();

analyticsRouter.get('/summary', controller.summary);
analyticsRouter.get('/yearly', controller.yearly);
analyticsRouter.get('/monthly', controller.monthly);
analyticsRouter.get('/stations', controller.stations);
analyticsRouter.get('/weather', controller.weather);
analyticsRouter.get('/correlation', controller.correlation);
analyticsRouter.get('/scatter', controller.scatter);
analyticsRouter.get('/metadata', controller.metadata);
