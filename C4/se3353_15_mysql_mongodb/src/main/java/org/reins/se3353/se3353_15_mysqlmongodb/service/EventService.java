package org.reins.se3353.se3353_15_mysqlmongodb.service;

import org.reins.se3353.se3353_15_mysqlmongodb.entity.Event;

public interface EventService {
    Event findEventById(Integer id);
}
